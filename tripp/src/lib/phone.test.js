import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { formatPhoneNumber, getPhonePlaceholder, sanitizePhoneInput } from './phone.js';

test('formats phone numbers using the configured Kvitt format', () => {
  assert.equal(formatPhoneNumber('0701234567', 'swedish'), '+46-70-123 45 67');
  assert.equal(formatPhoneNumber('0046701234567', 'international'), '+46 70 123 45 67');
  assert.equal(formatPhoneNumber('+46 70 123 45 67', 'national'), '070-123 45 67');
  assert.equal(formatPhoneNumber('12345678', 'norwegian'), '+47 123 45 678');
  assert.equal(getPhonePlaceholder('norwegian'), '+47 123 45 678');
});

test('keeps phone numbers optional and sanitizes other input', () => {
  assert.equal(formatPhoneNumber(''), '');
  assert.equal(sanitizePhoneInput('070abc 123'), '070 123');
  assert.equal(formatPhoneNumber('123'), '123');
});
