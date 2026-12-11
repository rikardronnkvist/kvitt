import { randomUUID } from 'node:crypto';
import { db } from '../db/database.js';
import { getFrontendPublicOrigin, getTrippPublicOrigin } from './public-origin.js';

const REGISTRATION_TOKEN_KEY = 'registration_access_token';
const PHONE_ENABLED_ENV = 'KVITT_PHONE_ENABLED';
const PHONE_FORMAT_ENV = 'KVITT_PHONE_FORMAT';
const TRIPP_ENABLED_ENV = 'TRIPP_ENABLED';
const DEFAULT_PHONE_AND_SWISH_ENABLED = true;
const DEFAULT_PHONE_FORMAT = 'swedish';
const ALLOWED_PHONE_FORMATS = new Set(['swedish', 'international', 'national', 'norwegian']);

function toBooleanSetting(value, fallback) {
  if (value == null) {
    return fallback;
  }
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) {
    return true;
  }
  if (['0', 'false', 'no', 'off'].includes(normalized)) {
    return false;
  }
  return fallback;
}

function normalizePhoneFormat(value) {
  const normalized = String(value || '').trim().toLowerCase();
  return ALLOWED_PHONE_FORMATS.has(normalized) ? normalized : DEFAULT_PHONE_FORMAT;
}

export function getRegistrationAccessToken() {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(REGISTRATION_TOKEN_KEY);
  return row?.value || null;
}

export function ensureRegistrationAccessToken() {
  const existing = getRegistrationAccessToken();
  if (existing) {
    return existing;
  }

  const generated = randomUUID();
  db.prepare(`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (?, ?, CURRENT_TIMESTAMP)
  `).run(REGISTRATION_TOKEN_KEY, generated);
  return generated;
}

export function setRegistrationAccessToken(token) {
  db.prepare(`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      updated_at = CURRENT_TIMESTAMP
  `).run(REGISTRATION_TOKEN_KEY, token);
}

export function resetRegistrationAccessToken() {
  const token = randomUUID();
  setRegistrationAccessToken(token);
  return token;
}

export function isValidRegistrationAccessToken(token) {
  const expected = getRegistrationAccessToken();
  if (!expected) {
    return false;
  }
  return token === expected;
}

export function isTrippEnabled() {
  return toBooleanSetting(process.env[TRIPP_ENABLED_ENV], false);
}

export function isValidTripInviteToken(token) {
  if (!token || !isTrippEnabled()) return false;
  const row = db.prepare(`
    SELECT 1 FROM trip_invites ti JOIN trips t ON t.id = ti.trip_id
    WHERE ti.token = ? AND datetime(ti.expires_at) > datetime('now')
      AND t.status = 'proposal' AND t.archived_at IS NULL
  `).get(token);
  return Boolean(row);
}

export function isValidInviteToken(token) {
  if (!token) return false;
  const row = db.prepare(`
    SELECT 1 FROM group_invites
    WHERE token = ? AND datetime(expires_at) > datetime('now')
  `).get(token);
  return Boolean(row) || isValidTripInviteToken(token);
}

export function getPhoneAndSwishEnabled() {
  return toBooleanSetting(process.env[PHONE_ENABLED_ENV], DEFAULT_PHONE_AND_SWISH_ENABLED);
}

export function getPhoneFormat() {
  return normalizePhoneFormat(process.env[PHONE_FORMAT_ENV] || DEFAULT_PHONE_FORMAT);
}

export function getPublicSettings() {
  return {
    phone_enabled: getPhoneAndSwishEnabled(),
    phone_format: getPhoneFormat(),
    tripp: {
      enabled: isTrippEnabled(),
      public_origin: isTrippEnabled() ? getTrippPublicOrigin() : null,
      kvitt_public_origin: getFrontendPublicOrigin(),
    },
  };
}
