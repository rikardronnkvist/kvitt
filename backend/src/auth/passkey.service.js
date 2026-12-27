import { randomUUID } from 'node:crypto';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { db } from '../db/database.js';
import { assignRandomAvatarIcon } from '../utils/avatar-icons.js';
import { challengeStore } from './challenge-store.js';
import { getWebAuthnConfig } from './webauthn.config.js';
import { getAuthUserById, signToken } from './token.js';
import { getPhoneAndSwishEnabled, getPhoneFormat, isValidInviteToken, isValidRegistrationAccessToken } from '../utils/settings.js';
import { normalizePhoneForComparison } from '../utils/phone.js';
import { logActivity, tryLogActivity } from '../utils/activity-log.js';
import { passkeyMessages } from '../i18n/sv-se.js';
import { isDevboxEnabled } from '../utils/devbox-mode.js';

function createHttpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function serializePublicKey(publicKey) {
  return Buffer.from(publicKey).toString('base64url');
}

function deserializePublicKey(publicKey) {
  return new Uint8Array(Buffer.from(publicKey, 'base64url'));
}

function safeTransports(transports) {
  if (!transports || transports.length === 0) {
    return null;
  }
  return JSON.stringify(transports);
}

function parseStoredTransports(transports) {
  if (!transports) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(transports);
    return Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function buildPasskeyUserName(displayName, uniqueSuffix) {
  const normalized = String(displayName || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s._-]/g, '')
    .trim()
    .replace(/\s+/g, '.');

  const base = normalized.length > 0 ? normalized : 'kvitt-user';
  const suffix = String(uniqueSuffix || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 10);
  const maxBaseLength = suffix ? 48 : 60;
  const truncatedBase = base.slice(0, maxBaseLength);

  return suffix ? `${truncatedBase}.${suffix}` : truncatedBase;
}

function getFirstUserAdminFlag() {
  const userCount = db.prepare('SELECT COUNT(*) AS count FROM users').get();
  return Number(userCount.count) === 0 ? 1 : 0;
}

function assertPhoneAvailable(phone) {
  const format = getPhoneFormat();
  const normalized = normalizePhoneForComparison(phone, format);
  if (!normalized) return;
  const users = db.prepare('SELECT phone FROM users WHERE is_placeholder = 0 AND phone IS NOT NULL').iterate();
  for (const user of users) {
    if (normalizePhoneForComparison(user.phone, format) === normalized) {
      throw createHttpError(409, passkeyMessages.phoneAlreadyRegistered);
    }
  }
}

function createPasskeyUser(displayName, phone, userHandle) {
  assertPhoneAvailable(phone);
  const insertUser = db.prepare(`
    INSERT INTO users (is_admin, full_name, phone, user_handle)
    VALUES (?, ?, ?, ?)
  `);
  const result = insertUser.run(getFirstUserAdminFlag(), displayName, phone, userHandle);
  const userId = Number(result.lastInsertRowid);
  assignRandomAvatarIcon(db, userId);
  return userId;
}

function savePasskey({ userId, credentialID, name, publicKey, counter, deviceType, backedUp, transports, rpID }) {
  const result = db.prepare(`
    INSERT INTO passkeys (user_id, credential_id, name, public_key, counter, device_type, backed_up, transports, rp_id, last_used_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
  `).run(
    userId,
    credentialID,
    name ?? null,
    serializePublicKey(publicKey),
    counter,
    deviceType,
    backedUp ? 1 : 0,
    safeTransports(transports),
    rpID,
  );
  return Number(result.lastInsertRowid);
}

function getPasskeyByCredentialId(credentialID) {
  return db.prepare(`
    SELECT
      p.id,
      p.user_id,
      p.credential_id,
      p.public_key,
      p.counter,
      p.device_type,
      p.backed_up,
      p.transports,
      p.rp_id
    FROM passkeys p
    WHERE p.credential_id = ?
  `).get(credentialID);
}

function getUserPasskeyById(userId, passkeyId) {
  return db.prepare(`
    SELECT id, user_id, name
    FROM passkeys
    WHERE id = ? AND user_id = ?
  `).get(passkeyId, userId);
}

function updatePasskeyUsage(passkeyId, newCounter, rpID) {
  db.prepare(`
    UPDATE passkeys
    SET counter = ?, rp_id = ?, last_used_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(newCounter, rpID, passkeyId);
}

function getUserForPasskeyEnrollment(userId) {
  return db.prepare(`
    SELECT id, full_name, user_handle
    FROM users
    WHERE id = ?
  `).get(userId);
}

function saveDevboxPasskey(userId, context) {
  const passkeyId = savePasskey({
    userId,
    credentialID: randomUUID(),
    publicKey: Uint8Array.of(0xff),
    counter: 0,
    deviceType: 'singleDevice',
    backedUp: false,
    rpID: getWebAuthnConfig().rpID,
  });
  db.prepare('UPDATE passkeys SET name = ? WHERE id = ?').run(passkeyMessages.devboxPasskey(passkeyId), passkeyId);
  logActivity({
    eventType: 'auth.passkey.created', action: 'create', actorUserId: userId,
    targetUserId: userId, entityType: 'passkey', entityId: passkeyId,
    metadata: { mode: 'devbox', device_type: 'singleDevice', backed_up: false },
    ipAddress: context.ipAddress || null,
  });
  return passkeyId;
}

export function createDevboxPasskeyForUser(userId, context = {}) {
  if (!isDevboxEnabled()) {
    throw createHttpError(404, passkeyMessages.devboxOnly);
  }
  const user = getAuthUserById(userId);
  if (!user) {
    throw createHttpError(404, passkeyMessages.devboxOnly);
  }
  const passkeyId = saveDevboxPasskey(userId, context);
  return { token: signToken(user, { currentPasskeyId: passkeyId }), user };
}

export function createDevboxRegistration(displayName, phone, registrationToken, context = {}) {
  if (!isDevboxEnabled()) {
    throw createHttpError(404, passkeyMessages.devboxOnly);
  }
  if (!isValidRegistrationAccessToken(registrationToken) && !isValidInviteToken(registrationToken)) {
    throw createHttpError(403, passkeyMessages.registrationDenied);
  }

  const savedPhone = getPhoneAndSwishEnabled() && phone?.trim() ? phone.trim() : null;
  const result = db.transaction(() => {
    const userId = createPasskeyUser(displayName, savedPhone, randomUUID());
    logActivity({
      eventType: 'auth.user.created', action: 'create', actorUserId: userId,
      targetUserId: userId, entityType: 'user', entityId: userId,
      metadata: { source: 'devbox', full_name: displayName, has_phone: Boolean(savedPhone) },
      ipAddress: context.ipAddress || null,
    });
    saveDevboxPasskey(userId, context);
    return { userId };
  })();
  const user = getAuthUserById(result.userId);
  return { token: signToken(user), user };
}

function getPasskeysForUser(userId) {
  const { rpID } = getWebAuthnConfig();
  return db.prepare(`
    SELECT id, credential_id, name, device_type, backed_up, transports, rp_id, created_at, last_used_at
    FROM passkeys
    WHERE user_id = ?
    ORDER BY created_at DESC, id DESC
  `).all(userId).map((passkey) => ({
    id: passkey.id,
    credential_id: passkey.credential_id,
    name: passkey.name || `Passkey ${passkey.id}`,
    device_type: passkey.device_type,
    backed_up: Boolean(passkey.backed_up),
    transports: parseStoredTransports(passkey.transports) || [],
    rp_id: passkey.rp_id,
    is_legacy: passkey.rp_id !== rpID,
    created_at: passkey.created_at,
    last_used_at: passkey.last_used_at,
  }));
}

export async function createRegistrationOptions(displayName, phone, registrationToken) {
  const allowed = isValidRegistrationAccessToken(registrationToken)
    || isValidInviteToken(registrationToken);
  if (!allowed) {
    throw createHttpError(403, 'Registrering är inte tillgänglig med den här länken.');
  }

  const savedPhone = getPhoneAndSwishEnabled() && phone?.trim() ? phone.trim() : null;
  assertPhoneAvailable(savedPhone);
  const config = getWebAuthnConfig();
  const requestId = randomUUID();
  const userHandle = randomUUID();

  const options = await generateRegistrationOptions({
    rpName: config.rpName,
    rpID: config.rpID,
    // Edge account chooser often prioritizes userName over userDisplayName.
    // Keep it readable so users can pick the right profile.
    userName: buildPasskeyUserName(displayName, userHandle),
    userDisplayName: displayName,
    // Persisting a stable user handle lets us identify accounts independently of user profile fields.
    userID: new TextEncoder().encode(userHandle),
    attestationType: 'none',
    authenticatorSelection: {
      residentKey: config.residentKey,
      userVerification: config.userVerification,
    },
  });

  challengeStore.set({
    requestId,
    purpose: 'register',
    challenge: options.challenge,
    userHandle,
    displayName,
    phone: savedPhone,
    expiresAt: Date.now() + config.challengeTtlMs,
  });

  return { requestId, options };
}

export async function verifyRegistration({ requestId, response }, context = {}) {
  const config = getWebAuthnConfig();
  // Consume (not just read) challenge to make each registration challenge single-use.
  const challengeEntry = challengeStore.consume({ requestId, purpose: 'register' });
  if (!challengeEntry) {
    throw createHttpError(400, 'Utmaningen har gått ut. Försök igen.');
  }

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: challengeEntry.challenge,
      expectedOrigin: config.origins,
      expectedRPID: config.rpID,
      requireUserVerification: true,
    });
  } catch (error) {
    throw createHttpError(400, error.message || 'Registreringen misslyckades.');
  }

  if (!verification.verified || !verification.registrationInfo) {
    throw createHttpError(400, 'Registreringen kunde inte verifieras.');
  }

  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
  const existingPasskey = getPasskeyByCredentialId(credential.id);
  if (existingPasskey) {
    throw createHttpError(409, 'Den här Passkeyn finns redan registrerad.');
  }

  const registrationResult = db.transaction(() => {
    const existingUser = db.prepare('SELECT id FROM users WHERE user_handle = ?').get(challengeEntry.userHandle);
    const createdNewUser = !existingUser;
    const resolvedUserId = existingUser
      ? Number(existingUser.id)
      : createPasskeyUser(challengeEntry.displayName, challengeEntry.phone ?? null, challengeEntry.userHandle);
    const passkeyId = savePasskey({
      userId: resolvedUserId,
      credentialID: credential.id,
      name: 'Primär Passkey',
      publicKey: credential.publicKey,
      counter: credential.counter,
      deviceType: credentialDeviceType,
      backedUp: credentialBackedUp,
      transports: credential.transports,
      rpID: config.rpID,
    });

    if (createdNewUser) {
      logActivity({
        eventType: 'auth.user.created',
        action: 'create',
        actorUserId: resolvedUserId,
        targetUserId: resolvedUserId,
        entityType: 'user',
        entityId: resolvedUserId,
        metadata: {
          source: 'passkey_registration',
          full_name: challengeEntry.displayName,
          has_phone: Boolean(challengeEntry.phone),
        },
        ipAddress: context.ipAddress || null,
      });
    }

    logActivity({
      eventType: 'auth.passkey.created',
      action: 'create',
      actorUserId: resolvedUserId,
      targetUserId: resolvedUserId,
      entityType: 'passkey',
      entityId: passkeyId,
      metadata: {
        mode: createdNewUser ? 'primary' : 'existing_user_primary',
        device_type: credentialDeviceType,
        backed_up: Boolean(credentialBackedUp),
      },
      ipAddress: context.ipAddress || null,
    });

    return { resolvedUserId, passkeyId };
  })();

  const user = getAuthUserById(registrationResult.resolvedUserId);
  return { token: signToken(user, { currentPasskeyId: registrationResult.passkeyId }), user };
}

export function listUserPasskeys(userId) {
  const user = getAuthUserById(userId);
  if (!user) {
    throw createHttpError(404, 'Användaren hittades inte.');
  }
  return getPasskeysForUser(userId);
}

export async function createUserPasskeyOptions(userId) {
  const config = getWebAuthnConfig();
  const user = getUserForPasskeyEnrollment(userId);
  if (!user) {
    throw createHttpError(404, 'Användaren hittades inte.');
  }

  const displayName = user.full_name || `Användare ${user.id}`;
  const userPasskeys = getPasskeysForUser(userId);
  const requestId = randomUUID();

  const options = await generateRegistrationOptions({
    rpName: config.rpName,
    rpID: config.rpID,
    userName: buildPasskeyUserName(displayName, user.id),
    userDisplayName: displayName,
    userID: new TextEncoder().encode(user.user_handle),
    attestationType: 'none',
    authenticatorSelection: {
      residentKey: config.residentKey,
      userVerification: config.userVerification,
    },
    // Passkeys bound to a legacy RP ID do not exist for the new RP ID, so they must not block creating a new one.
    excludeCredentials: userPasskeys.filter((passkey) => !passkey.is_legacy).map((passkey) => ({
      id: passkey.credential_id,
      type: 'public-key',
      transports: passkey.transports,
    })),
  });

  challengeStore.set({
    requestId,
    purpose: 'register-existing',
    challenge: options.challenge,
    userId,
    expiresAt: Date.now() + config.challengeTtlMs,
  });

  return { requestId, options };
}

export async function verifyUserPasskeyRegistration({ requestId, response, userId }, context = {}) {
  const config = getWebAuthnConfig();
  const challengeEntry = challengeStore.consume({ requestId, purpose: 'register-existing' });
  if (!challengeEntry) {
    throw createHttpError(400, 'Utmaningen har gått ut. Försök igen.');
  }
  if (Number(challengeEntry.userId) !== Number(userId)) {
    throw createHttpError(403, 'Registreringsutmaningen matchar inte användaren.');
  }

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: challengeEntry.challenge,
      expectedOrigin: config.origins,
      expectedRPID: config.rpID,
      requireUserVerification: true,
    });
  } catch (error) {
    throw createHttpError(400, error.message || 'Registreringen misslyckades.');
  }

  if (!verification.verified || !verification.registrationInfo) {
    throw createHttpError(400, 'Registreringen kunde inte verifieras.');
  }

  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
  const existingPasskey = getPasskeyByCredentialId(credential.id);
  if (existingPasskey) {
    throw createHttpError(409, 'Den här Passkeyn finns redan registrerad.');
  }

  const passkeyId = savePasskey({
    userId,
    credentialID: credential.id,
    name: 'Extra Passkey',
    publicKey: credential.publicKey,
    counter: credential.counter,
    deviceType: credentialDeviceType,
    backedUp: credentialBackedUp,
    transports: credential.transports,
    rpID: config.rpID,
  });

  tryLogActivity({
    eventType: 'auth.passkey.created',
    action: 'create',
    actorUserId: userId,
    targetUserId: userId,
    entityType: 'passkey',
    entityId: passkeyId,
    metadata: {
      mode: 'extra',
      device_type: credentialDeviceType,
      backed_up: Boolean(credentialBackedUp),
    },
    ipAddress: context.ipAddress || null,
  });

  const user = getAuthUserById(userId);
  return { token: signToken(user, { currentPasskeyId: passkeyId }), user };
}

export function updateUserPasskeyName(userId, passkeyId, name, context = {}) {
  const passkey = getUserPasskeyById(userId, passkeyId);
  if (!passkey) {
    throw createHttpError(404, 'Passkeyn hittades inte.');
  }

  db.prepare('UPDATE passkeys SET name = ? WHERE id = ?').run(name, passkeyId);
  tryLogActivity({
    eventType: 'auth.passkey.updated',
    action: 'update',
    actorUserId: userId,
    targetUserId: userId,
    entityType: 'passkey',
    entityId: passkeyId,
    metadata: {
      before: {
        name: passkey.name,
      },
      after: {
        name,
      },
    },
    ipAddress: context.ipAddress || null,
  });

  return getPasskeysForUser(userId).find((row) => Number(row.id) === Number(passkeyId)) || null;
}

export function deleteUserPasskey(userId, passkeyId, currentPasskeyId, context = {}) {
  const passkey = getUserPasskeyById(userId, passkeyId);
  if (!passkey) {
    throw createHttpError(404, 'Passkeyn hittades inte.');
  }

  if (!currentPasskeyId) {
    throw createHttpError(400, 'Logga in igen med passkey innan du tar bort en passkey.');
  }

  if (Number(currentPasskeyId) === Number(passkeyId)) {
    throw createHttpError(400, 'Du kan inte ta bort passkeyn som används i den här sessionen.');
  }

  db.prepare('DELETE FROM passkeys WHERE id = ? AND user_id = ?').run(passkeyId, userId);
  tryLogActivity({
    eventType: 'auth.passkey.deleted',
    action: 'delete',
    actorUserId: userId,
    targetUserId: userId,
    entityType: 'passkey',
    entityId: passkeyId,
    metadata: {
      deleted_passkey_name: passkey.name,
    },
    ipAddress: context.ipAddress || null,
  });
}

export async function createAuthenticationOptions(requestedRpID) {
  const config = getWebAuthnConfig();
  const rpID = requestedRpID || config.rpID;
  if (!config.allowedRpIDs.includes(rpID)) {
    throw createHttpError(400, passkeyMessages.invalidRpId);
  }
  const requestId = randomUUID();

  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: config.userVerification,
  });

  challengeStore.set({
    requestId,
    purpose: 'login',
    challenge: options.challenge,
    expiresAt: Date.now() + config.challengeTtlMs,
  });

  return { requestId, options };
}

export async function verifyAuthentication({ requestId, response }, context = {}) {
  const config = getWebAuthnConfig();
  // Challenges are single-use to prevent replaying signed assertions.
  const challengeEntry = challengeStore.consume({ requestId, purpose: 'login' });
  if (!challengeEntry) {
    throw createHttpError(400, 'Utmaningen har gått ut. Försök igen.');
  }

  const passkey = getPasskeyByCredentialId(response.id);
  if (!passkey) {
    throw createHttpError(401, 'Inloggningen misslyckades.');
  }

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challengeEntry.challenge,
      expectedOrigin: config.origins,
      // The authenticator only signs for the RP ID the passkey was created on, so any allowed RP ID is safe here.
      expectedRPID: config.allowedRpIDs,
      credential: {
        id: passkey.credential_id,
        publicKey: deserializePublicKey(passkey.public_key),
        counter: Number(passkey.counter),
        transports: parseStoredTransports(passkey.transports),
      },
      requireUserVerification: true,
    });
  } catch (error) {
    throw createHttpError(401, error.message || 'Inloggningen misslyckades.');
  }

  if (!verification.verified || !verification.authenticationInfo) {
    throw createHttpError(401, 'Inloggningen misslyckades.');
  }

  const user = getAuthUserById(passkey.user_id);
  if (!user) {
    throw createHttpError(404, 'Användaren hittades inte.');
  }

  const token = signToken(user, { currentPasskeyId: passkey.id });
  db.transaction(() => {
    updatePasskeyUsage(
      passkey.id,
      verification.authenticationInfo.newCounter,
      verification.authenticationInfo.rpID || passkey.rp_id || config.rpID,
    );

    if (verification.authenticationInfo.rpID === config.rpID) {
      const oldPasskeys = db.prepare(`
        SELECT id, name FROM passkeys
        WHERE user_id = ? AND (rp_id IS NULL OR rp_id <> ?)
      `).all(user.id, config.rpID);
      const remove = db.prepare('DELETE FROM passkeys WHERE id = ? AND user_id = ?');
      for (const oldPasskey of oldPasskeys) {
        remove.run(oldPasskey.id, user.id);
        logActivity({
          eventType: 'auth.passkey.deleted',
          action: 'delete',
          actorUserId: user.id,
          targetUserId: user.id,
          entityType: 'passkey',
          entityId: oldPasskey.id,
          metadata: { deleted_passkey_name: oldPasskey.name, reason: 'rp_id_migration' },
          ipAddress: context.ipAddress || null,
        });
      }
    }
  })();

  tryLogActivity({
    eventType: 'auth.login.succeeded',
    action: 'login',
    actorUserId: user.id,
    targetUserId: user.id,
    entityType: 'session',
    entityId: passkey.id,
    metadata: {
      passkey_id: passkey.id,
      credential_id: passkey.credential_id,
    },
    ipAddress: context.ipAddress || null,
  });

  return { token, user };
}

export function getPasskeyAvailability() {
  const config = getWebAuthnConfig();
  return {
    available: Boolean(config.rpID && config.origins.length > 0),
    rpID: config.rpID,
    legacyRpIDs: config.legacyRpIDs,
    rpName: config.rpName,
    devbox_available: isDevboxEnabled(),
  };
}

export function isPasskeyMigrationRequired(userId) {
  const config = getWebAuthnConfig();
  if (config.legacyRpIDs.length === 0) {
    return false;
  }

  const current = db.prepare('SELECT COUNT(*) AS count FROM passkeys WHERE user_id = ? AND rp_id = ?').get(userId, config.rpID);
  return Number(current.count) === 0;
}
