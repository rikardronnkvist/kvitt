import { browserSupportsWebAuthn, startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { del, get, post, put } from '../api/client.js';
import { isAppleMobile, isEmbeddedBrowser } from '../lib/embeddedBrowser.js';
import { t } from '../lib/i18n.js';
import { runWithRpIdFallback } from '../lib/passkeyFallback.js';

function isCancelError(error) {
  return error?.name === 'AbortError'
    || error?.name === 'NotAllowedError'
    || String(error?.message || '').toLowerCase().includes('cancel');
}

// These failures happen entirely in the browser, so the server only learns about them from this report.
export async function reportRegistrationError(error) {
  try {
    await post('/api/auth/passkey/register/client-error', { name: String(error?.name || 'Error') });
  } catch {
    // Reporting must never hide the original error.
  }
}

export async function startRegistrationCompat(optionsJSON) {
  try {
    try {
      return await startRegistration({ optionsJSON });
    } catch (error) {
      if (error instanceof TypeError) {
        return await startRegistration(optionsJSON);
      }
      throw error;
    }
  } catch (error) {
    void reportRegistrationError(error);
    throw error;
  }
}

async function startAuthenticationCompat(optionsJSON) {
  try {
    return await startAuthentication({ optionsJSON });
  } catch (error) {
    if (error instanceof TypeError) {
      return startAuthentication(optionsJSON);
    }
    throw error;
  }
}

let availabilityRequest = null;

function fetchServerAvailability() {
  availabilityRequest ??= get('/api/auth/passkey/available').catch((error) => {
    availabilityRequest = null;
    throw error;
  });
  return availabilityRequest;
}

export async function checkPasskeyAvailability() {
  const browserAvailable = browserSupportsWebAuthn();
  if (!browserAvailable) {
    return false;
  }

  const serverAvailability = await fetchServerAvailability();
  return Boolean(serverAvailability.available);
}

// RP IDs of earlier passkey addresses that can still be used to log in during a migration.
export async function getLegacyRpIds() {
  try {
    const serverAvailability = await fetchServerAvailability();
    return Array.isArray(serverAvailability.legacyRpIDs) ? serverAvailability.legacyRpIDs : [];
  } catch {
    return [];
  }
}

export async function registerWithPasskey(displayName, phone, registrationToken) {
  const optionsResponse = await post('/api/auth/passkey/register/options', {
    displayName,
    phone,
    registration_token: registrationToken,
  });
  const response = await startRegistrationCompat(optionsResponse.options);
  return post('/api/auth/passkey/register/verify', {
    requestId: optionsResponse.requestId,
    response,
  });
}

export async function listMyPasskeys() {
  const data = await get('/api/auth/passkey/mine');
  return Array.isArray(data.passkeys) ? data.passkeys : [];
}

export async function addPasskeyToAccount() {
  const availability = await fetchServerAvailability();
  if (availability.devbox_available === true) {
    return post('/api/auth/passkey/mine/devbox', {});
  }
  const optionsResponse = await post('/api/auth/passkey/mine/options', {});
  const response = await startRegistrationCompat(optionsResponse.options);
  return post('/api/auth/passkey/mine/verify', {
    requestId: optionsResponse.requestId,
    response,
  });
}

export async function renameMyPasskey(passkeyId, name) {
  return put(`/api/auth/passkey/mine/${passkeyId}`, { name });
}

export async function deleteMyPasskey(passkeyId) {
  await del(`/api/auth/passkey/mine/${passkeyId}`);
}

async function loginAttempt(rpID) {
  const optionsResponse = await post('/api/auth/passkey/login/options', rpID ? { rp_id: rpID } : {});
  const response = await startAuthenticationCompat(optionsResponse.options);
  return post('/api/auth/passkey/login/verify', {
    requestId: optionsResponse.requestId,
    response,
  });
}

// Tries the current RP ID first, then any legacy RP IDs while users are migrating.
export async function loginWithPasskey() {
  const legacyRpIds = await getLegacyRpIds();
  return runWithRpIdFallback([undefined, ...legacyRpIds], loginAttempt, isCancelError);
}

export async function loginWithLegacyPasskey() {
  const legacyRpIds = await getLegacyRpIds();
  return runWithRpIdFallback(legacyRpIds, loginAttempt, isCancelError);
}

// On iOS in a regular browser, the likely cause is the chosen passkey provider, not the browser.
export function needsAppleRegistrationHelp(error) {
  return error?.name === 'NotAllowedError'
    && isAppleMobile(navigator)
    && !isEmbeddedBrowser(navigator.userAgent, { standalone: navigator.standalone === true });
}

export function getPasskeyErrorMessage(error, mode) {
  if (mode === 'register' && error?.name === 'InvalidStateError') return t('auth.passkeyAlreadyRegistered');
  if (isCancelError(error)) {
    return mode === 'register' ? t('auth.passkeyRegistrationCancelled') : t('auth.passkeyLoginFailed');
  }

  if (error?.message) {
    return error.message;
  }

  return mode === 'register' ? t('auth.passkeyRegistrationCancelled') : t('auth.passkeyLoginFailed');
}
