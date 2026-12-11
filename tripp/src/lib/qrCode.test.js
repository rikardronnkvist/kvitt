import assert from 'node:assert/strict';
import test from 'node:test';
import { createQrDataUrl, isValidQrSession, parseScannedCode, verifyQrLoginJwt } from './qrCode.js';

const token = ['a'.repeat(8), '1'.repeat(4), '2'.repeat(4), '3'.repeat(4), '4'.repeat(12)].join('-');
const secret = ['b'.repeat(8), '5'.repeat(4), '6'.repeat(4), '7'.repeat(4), '8'.repeat(12)].join('-');
const invite = 'test-invite-token-123456789';

test('accepts trip and Kvitt invitations and QR login codes without trusting their origin', () => {
  assert.deepEqual(parseScannedCode(`https://tripp.example/join/${invite}`), { type: 'trip', token: invite });
  assert.deepEqual(parseScannedCode(`/invite/${invite}`), { type: 'group', token: invite });
  assert.deepEqual(parseScannedCode(`https://kvitt.example/qr-login/${token}`), { type: 'login', token });
  assert.deepEqual(parseScannedCode(invite), { type: 'invite', token: invite });
  for (const value of ['', '/join/short', '/invite/../../admin', `/qr-login/${token}/claim`, 'javascript:alert(1)', 'https://user@example.com/invite/valid-token']) {
    assert.equal(parseScannedCode(value), null);
  }
});

test('validates QR session URLs and keeps the claim secret out of the QR code', () => {
  const session = { token, claimSecret: secret, loginUrl: `https://kvitt.example/qr-login/${token}` };
  assert.equal(isValidQrSession(session), true);
  assert.match(createQrDataUrl(session.loginUrl), /^data:image\/svg\+xml/);
  for (const invalid of [
    { ...session, token: '../admin' },
    { ...session, claimSecret: token },
    { ...session, loginUrl: `https://kvitt.example/qr-login/${token}?claimSecret=${secret}` },
    { ...session, loginUrl: `javascript:/qr-login/${token}` },
    { ...session, loginUrl: `http://example.com/qr-login/${token}` },
    { ...session, loginUrl: `https://kvitt.example/qr-login/${secret}` },
  ]) assert.equal(isValidQrSession(invalid), false);
});

test('accepts only a valid JWT verified by the backend', async () => {
  let request;
  const fetchImpl = async (...args) => {
    request = args;
    return { ok: true, json: async () => ({ user: { id: 42 } }) };
  };
  assert.equal(await verifyQrLoginJwt('header.payload.signature', fetchImpl), true);
  assert.deepEqual(request, ['/api/auth/me', { headers: { Authorization: 'Bearer header.payload.signature' } }]);
  assert.equal(await verifyQrLoginJwt('invalid', fetchImpl), false);
  assert.equal(await verifyQrLoginJwt('a.b.c'.repeat(1500), fetchImpl), false);
  assert.equal(await verifyQrLoginJwt('a.b.c', async () => ({ ok: false })), false);
  assert.equal(await verifyQrLoginJwt('a.b.c', async () => ({ ok: true, json: async () => ({ user: { id: '42' } }) })), false);
});
