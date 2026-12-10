import assert from 'node:assert/strict';
import test from 'node:test';
import { getQrLoginReturnPath } from './qrCode.js';

test('returns to the page where the QR code was scanned', () => {
  assert.equal(getQrLoginReturnPath('/groups/trip?tab=expenses#recent'), '/groups/trip?tab=expenses#recent');
  assert.equal(getQrLoginReturnPath('/login?invite=invite-token'), '/login?invite=invite-token');
});

test('falls back to the app for missing, external or QR login destinations', () => {
  for (const value of [
    undefined, '', 'https://example.com/', '//example.com/', '/\\example.com/',
    '/\n/example.com/', '/qr-login/a386319f-1320-4d80-a9df-985917196208',
    '/other/../qr-login/a386319f-1320-4d80-a9df-985917196208',
  ]) {
    assert.equal(getQrLoginReturnPath(value), '/');
  }
});
