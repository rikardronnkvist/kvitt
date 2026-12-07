// Minimal Web Push sender: VAPID (RFC 8292) + aes128gcm payload encryption (RFC 8291, RFC 8188).
import {
  createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign,
} from 'node:crypto';

const RECORD_SIZE = 4096;
const DEFAULT_TTL_SECONDS = 4 * 7 * 24 * 60 * 60;
const JWT_LIFETIME_SECONDS = 12 * 60 * 60;

function b64url(input) {
  return Buffer.from(input).toString('base64url');
}

function decodeKey(value, expectedLength, name) {
  const key = Buffer.from(value ?? '', 'base64url');
  if (key.length !== expectedLength) {
    throw new Error(`Invalid ${name}: expected ${expectedLength} bytes`);
  }
  return key;
}

export function generateVapidKeys() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    publicKey: b64url(ecdh.getPublicKey()),
    privateKey: b64url(ecdh.getPrivateKey()),
  };
}

export function createVapidAuthorization(endpoint, { publicKey, privateKey, subject }) {
  const pub = decodeKey(publicKey, 65, 'VAPID public key');
  const priv = decodeKey(privateKey, 32, 'VAPID private key');
  const key = createPrivateKey({
    key: {
      kty: 'EC', crv: 'P-256', d: b64url(priv), x: b64url(pub.subarray(1, 33)), y: b64url(pub.subarray(33, 65)),
    },
    format: 'jwk',
  });

  const header = b64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64url(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + JWT_LIFETIME_SECONDS,
    sub: subject,
  }));
  const unsigned = `${header}.${claims}`;
  const signature = sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${unsigned}.${b64url(signature)}, k=${b64url(pub)}`;
}

export function encryptPayload(payload, { p256dh, auth }) {
  const uaPublic = decodeKey(p256dh, 65, 'subscription p256dh key');
  const authSecret = decodeKey(auth, 16, 'subscription auth secret');

  const ecdh = createECDH('prime256v1');
  const asPublic = ecdh.generateKeys();
  const sharedSecret = ecdh.computeSecret(uaPublic);

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', sharedSecret, authSecret, keyInfo, 32));
  const salt = randomBytes(16);
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));

  // Single record: payload followed by the 0x02 last-record delimiter.
  const plaintext = Buffer.concat([Buffer.from(payload), Buffer.from([2])]);
  if (plaintext.length + 16 > RECORD_SIZE) {
    throw new Error('Push payload too large');
  }
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);

  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, ciphertext]);
}

export async function sendNotification(subscription, payload, vapid, { ttl = DEFAULT_TTL_SECONDS } = {}) {
  const body = encryptPayload(payload, subscription.keys);
  const res = await fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      Authorization: createVapidAuthorization(subscription.endpoint, vapid),
      TTL: String(ttl),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
    },
    body,
  });
  if (!res.ok) {
    const err = new Error(`Push service responded with ${res.status}`);
    err.statusCode = res.status;
    throw err;
  }
  return res;
}
