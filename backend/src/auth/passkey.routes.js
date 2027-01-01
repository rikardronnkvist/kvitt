import express from 'express';
import { z } from 'zod';
import { db } from '../db/database.js';
import { getPhoneAndSwishEnabled, isValidInviteToken, isValidRegistrationAccessToken } from '../utils/settings.js';
import requireAuth from '../middleware/auth.js';
import {
  createAuthenticationOptions,
  createDevboxPasskeyForUser,
  createRegistrationOptions,
  createUserPasskeyOptions,
  deleteUserPasskey,
  getPasskeyAvailability,
  listUserPasskeys,
  updateUserPasskeyName,
  verifyAuthentication,
  verifyRegistration,
  verifyUserPasskeyRegistration,
} from './passkey.service.js';
import { resolveRequestIp, tryLogActivity } from '../utils/activity-log.js';
import { passkeyMessages } from '../i18n/sv-se.js';
import { isDevboxEnabled } from '../utils/devbox-mode.js';

const router = express.Router();

export const registerOptionsSchema = z.object({
  displayName: z.string().trim().min(1).max(100),
  phone: z.string().trim().max(30).regex(/^(?:\+?[0-9][0-9\s-]*)?$/u).optional(),
  registration_token: z.string().trim().min(1),
});

// Only known error names are logged: the endpoint is public, so free text could fill or forge log lines.
const clientErrorSchema = z.object({
  name: z.enum([
    'AbortError', 'ConstraintError', 'InvalidStateError', 'NotAllowedError', 'NotReadableError',
    'NotSupportedError', 'SecurityError', 'TypeError', 'UnknownError',
  ]).catch('other'),
});

const verifyRegistrationSchema = z.object({
  requestId: z.string().uuid(),
  response: z.record(z.unknown()),
});
const verifyRecoverySchema = verifyRegistrationSchema.extend({ confirmDetails: z.boolean().optional() });

const verifyLoginSchema = z.object({
  requestId: z.string().uuid(),
  response: z.record(z.unknown()),
});

const loginOptionsSchema = z.object({
  rp_id: z.string().trim().min(1).max(253).optional(),
});

const updatePasskeyNameSchema = z.object({
  name: z.string().trim().min(1).max(100),
});

router.get('/register-access', (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  const allowed = token.length > 0
    && (isValidRegistrationAccessToken(token) || isValidInviteToken(token));
  return res.json({ allowed });
});

router.get('/available', (_req, res) => {
  return res.json(getPasskeyAvailability());
});

router.post('/register/options', async (req, res, next) => {
  const parsed = registerOptionsSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: passkeyMessages.invalidRegistration, details: parsed.error.flatten() });
  }

  try {
    const data = await createRegistrationOptions(parsed.data.displayName, parsed.data.phone, parsed.data.registration_token);
    return res.json(data);
  } catch (error) {
    return next(error);
  }
});

router.post('/register/verify', async (req, res, next) => {
  const parsed = verifyRegistrationSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Ogiltigt registreringssvar.', details: parsed.error.flatten() });
  }

  try {
    const data = await verifyRegistration(parsed.data, { ipAddress: resolveRequestIp(req) });
    return res.status(201).json(data);
  } catch (error) {
    return next(error);
  }
});

router.post('/register/client-error', (req, res) => {
  const parsed = clientErrorSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: passkeyMessages.invalidRegistration });
  }

  console.warn(JSON.stringify({
    event: 'passkey.register.client_error',
    name: parsed.data.name,
    host: String(req.get('host') || '').slice(0, 100),
    user_agent: String(req.get('user-agent') || '').slice(0, 300),
  }));
  return res.status(204).send();
});

router.get('/mine', requireAuth, (req, res, next) => {
  try {
    const passkeys = listUserPasskeys(req.user.id);
    return res.json({ passkeys });
  } catch (error) {
    return next(error);
  }
});

router.post('/mine/devbox', requireAuth, (req, res, next) => {
  if (!isDevboxEnabled()) return res.status(404).json({ error: passkeyMessages.devboxOnly });
  try {
    const data = db.transaction(() => createDevboxPasskeyForUser(req.user.id, { ipAddress: resolveRequestIp(req) }))();
    return res.status(201).json(data);
  } catch (error) {
    return next(error);
  }
});

router.post('/mine/options', requireAuth, async (req, res, next) => {
  try {
    const data = await createUserPasskeyOptions(req.user.id);
    return res.json(data);
  } catch (error) {
    return next(error);
  }
});

router.post('/mine/verify', requireAuth, async (req, res, next) => {
  const parsed = verifyRegistrationSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Ogiltigt registreringssvar.', details: parsed.error.flatten() });
  }

  try {
    const data = await verifyUserPasskeyRegistration(
      { ...parsed.data, userId: req.user.id },
      { ipAddress: resolveRequestIp(req) },
    );
    return res.status(201).json(data);
  } catch (error) {
    return next(error);
  }
});

router.put('/mine/:passkeyId', requireAuth, (req, res, next) => {
  const passkeyId = Number(req.params.passkeyId);
  if (!Number.isInteger(passkeyId) || passkeyId <= 0) {
    return res.status(400).json({ error: 'Ogiltig passkey.' });
  }

  const parsed = updatePasskeyNameSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Ogiltigt passkey-namn.', details: parsed.error.flatten() });
  }

  try {
    const updated = updateUserPasskeyName(req.user.id, passkeyId, parsed.data.name, { ipAddress: resolveRequestIp(req) });
    if (!updated) {
      return res.status(404).json({ error: 'Passkeyn hittades inte.' });
    }
    return res.json(updated);
  } catch (error) {
    return next(error);
  }
});

router.delete('/mine/:passkeyId', requireAuth, (req, res, next) => {
  const passkeyId = Number(req.params.passkeyId);
  if (!Number.isInteger(passkeyId) || passkeyId <= 0) {
    return res.status(400).json({ error: 'Ogiltig passkey.' });
  }

  try {
    deleteUserPasskey(req.user.id, passkeyId, req.user.current_passkey_id, { ipAddress: resolveRequestIp(req) });
    return res.status(204).send();
  } catch (error) {
    return next(error);
  }
});

router.post('/login/options', async (req, res, next) => {
  const parsed = loginOptionsSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({ error: passkeyMessages.invalidRpId, details: parsed.error.flatten() });
  }

  try {
    const data = await createAuthenticationOptions(parsed.data.rp_id);
    return res.json(data);
  } catch (error) {
    return next(error);
  }
});

router.post('/login/verify', async (req, res, next) => {
  const parsed = verifyLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Ogiltigt inloggningssvar.', details: parsed.error.flatten() });
  }

  try {
    const data = await verifyAuthentication(parsed.data, { ipAddress: resolveRequestIp(req) });
    return res.json(data);
  } catch (error) {
    const credentialId = typeof parsed.data.response?.id === 'string'
      ? parsed.data.response.id
      : null;
    const errorMessage = typeof error?.message === 'string' ? error.message : 'Inloggningen misslyckades.';
    tryLogActivity({
      eventType: 'auth.login.failed',
      action: 'login',
      entityType: 'session',
      metadata: {
        credential_id: credentialId,
        reason: errorMessage,
      },
      ipAddress: resolveRequestIp(req),
    });
    return next(error);
  }
});

function getValidRecoveryToken(token) {
  return db.prepare(`
    SELECT rt.id, rt.user_id, u.full_name, u.phone,
           EXISTS(SELECT 1 FROM passkeys p WHERE p.user_id = u.id) AS has_passkeys
    FROM user_recovery_tokens rt
    JOIN users u ON u.id = rt.user_id AND u.is_placeholder = 0
    WHERE rt.token = ?
      AND rt.used_at IS NULL
      AND datetime(rt.expires_at) > datetime('now')
  `).get(token);
}

router.post('/recover/:token/details', (req, res) => {
  const row = getValidRecoveryToken(req.params.token);
  res.set('Cache-Control', 'no-store');
  if (!row) {
    return res.status(410).json({ error: passkeyMessages.recoveryExpired });
  }
  const confirmationRequired = !row.has_passkeys;
  const phoneEnabled = getPhoneAndSwishEnabled();
  return res.json({
    confirmation_required: confirmationRequired,
    devbox_available: isDevboxEnabled(),
    ...(confirmationRequired ? {
      full_name: row.full_name,
      phone_enabled: phoneEnabled,
      ...(phoneEnabled ? { phone: row.phone } : {}),
    } : {}),
  });
});

router.post('/recover/:token/devbox', (req, res, next) => {
  if (!isDevboxEnabled()) return res.status(404).json({ error: passkeyMessages.devboxOnly });
  const parsed = z.object({ confirmDetails: z.boolean().optional() }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: passkeyMessages.invalidRegistration });
  const row = getValidRecoveryToken(req.params.token);
  if (!row) return res.status(410).json({ error: passkeyMessages.recoveryExpired });
  if (!row.has_passkeys && parsed.data.confirmDetails !== true) {
    return res.status(400).json({ error: passkeyMessages.recoveryDetailsConfirmationRequired });
  }
  try {
    const data = db.transaction(() => {
      const result = createDevboxPasskeyForUser(row.user_id, { ipAddress: resolveRequestIp(req) });
      db.prepare('UPDATE user_recovery_tokens SET used_at = CURRENT_TIMESTAMP WHERE id = ?').run(row.id);
      return result;
    })();
    return res.status(201).json(data);
  } catch (error) {
    return next(error);
  }
});

router.post('/recover/:token/options', async (req, res, next) => {
  const recoveryToken = req.params.token;
  const row = getValidRecoveryToken(recoveryToken);
  if (!row) {
    return res.status(410).json({ error: 'Återhämtningslänken har gått ut eller redan använts.' });
  }
  try {
    const data = await createUserPasskeyOptions(row.user_id);
    return res.json(data);
  } catch (error) {
    return next(error);
  }
});

router.post('/recover/:token/verify', async (req, res, next) => {
  const parsed = verifyRecoverySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Ogiltigt registreringssvar.', details: parsed.error.flatten() });
  }

  const recoveryToken = req.params.token;
  const row = getValidRecoveryToken(recoveryToken);
  if (!row) {
    return res.status(410).json({ error: 'Återhämtningslänken har gått ut eller redan använts.' });
  }
  if (!row.has_passkeys && parsed.data.confirmDetails !== true) {
    return res.status(400).json({ error: passkeyMessages.recoveryDetailsConfirmationRequired });
  }

  try {
    const data = await verifyUserPasskeyRegistration(
      { ...parsed.data, userId: row.user_id },
      { ipAddress: resolveRequestIp(req) },
    );
    db.prepare('UPDATE user_recovery_tokens SET used_at = CURRENT_TIMESTAMP WHERE id = ?').run(row.id);
    return res.status(201).json(data);
  } catch (error) {
    return next(error);
  }
});

export default router;
