import {
  createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify,
} from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createVapidAuthorization, encryptPayload, generateVapidKeys, sendNotification,
} from '../web-push.js';

function createBrowserSubscription() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const authSecret = randomBytes(16);
  return {
    ecdh,
    authSecret,
    keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: authSecret.toString('base64url') },
  };
}

// Decrypts like a user agent would (RFC 8291 / RFC 8188).
function decrypt(body, { ecdh, authSecret }) {
  const salt = body.subarray(0, 16);
  const recordSize = body.readUInt32BE(16);
  const idLength = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idLength);
  const ciphertext = body.subarray(21 + idLength);

  const sharedSecret = ecdh.computeSecret(asPublic);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', sharedSecret, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));

  const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(ciphertext.subarray(-16));
  const plaintext = Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()]);
  return { recordSize, idLength, plaintext };
}

function publicKeyFromRaw(raw) {
  return createPublicKey({
    key: {
      kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url'),
    },
    format: 'jwk',
  });
}

describe('web push', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('encrypts payloads that the subscriber can decrypt', () => {
    const subscription = createBrowserSubscription();
    const body = encryptPayload('{"title":"Hej"}', subscription.keys);
    const { recordSize, idLength, plaintext } = decrypt(body, subscription);

    expect(recordSize).toBe(4096);
    expect(idLength).toBe(65);
    expect(plaintext.at(-1)).toBe(2);
    expect(plaintext.subarray(0, -1).toString()).toBe('{"title":"Hej"}');
  });

  it('rejects invalid subscription keys and oversized payloads', () => {
    const { keys } = createBrowserSubscription();
    expect(() => encryptPayload('x', { ...keys, auth: 'short' })).toThrow();
    expect(() => encryptPayload('x', { ...keys, p256dh: 'short' })).toThrow();
    expect(() => encryptPayload('x'.repeat(4096), keys)).toThrow();
  });

  it('creates a valid VAPID authorization header', () => {
    const vapidKeys = generateVapidKeys();
    const header = createVapidAuthorization('https://push.example.com/send/abc', {
      ...vapidKeys,
      subject: 'mailto:admin@example.com',
    });

    const [, token, k] = header.match(/^vapid t=([^,]+), k=(.+)$/);
    expect(k).toBe(vapidKeys.publicKey);

    const [encodedHeader, encodedClaims, signature] = token.split('.');
    expect(JSON.parse(Buffer.from(encodedHeader, 'base64url'))).toEqual({ typ: 'JWT', alg: 'ES256' });
    const claims = JSON.parse(Buffer.from(encodedClaims, 'base64url'));
    expect(claims.aud).toBe('https://push.example.com');
    expect(claims.sub).toBe('mailto:admin@example.com');
    expect(claims.exp).toBeGreaterThan(Date.now() / 1000);
    expect(claims.exp).toBeLessThanOrEqual(Date.now() / 1000 + 24 * 60 * 60);

    const valid = verify(
      'sha256',
      Buffer.from(`${encodedHeader}.${encodedClaims}`),
      { key: publicKeyFromRaw(Buffer.from(k, 'base64url')), dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    );
    expect(valid).toBe(true);
  });

  it('posts the encrypted payload and reports push service errors', async () => {
    const subscription = createBrowserSubscription();
    const vapid = { ...generateVapidKeys(), subject: 'mailto:admin@example.com' };
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);

    await sendNotification({ endpoint: 'https://push.example.com/send/abc', keys: subscription.keys }, 'hello', vapid);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://push.example.com/send/abc');
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Encoding']).toBe('aes128gcm');
    expect(init.headers.TTL).toBe('2419200');
    expect(init.headers.Authorization).toMatch(/^vapid t=/);
    expect(decrypt(init.body, subscription).plaintext.subarray(0, -1).toString()).toBe('hello');

    fetchMock.mockResolvedValue(new Response(null, { status: 410 }));
    await expect(sendNotification({ endpoint: 'https://push.example.com/send/abc', keys: subscription.keys }, 'hello', vapid))
      .rejects.toMatchObject({ statusCode: 410 });
  });
});
