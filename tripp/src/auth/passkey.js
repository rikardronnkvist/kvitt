import { browserSupportsWebAuthn, startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { get, post } from '../api/client.js';
import { isAppleMobile, isEmbeddedBrowser } from '../lib/embeddedBrowser.js';
import { t } from '../lib/i18n.js';
import { runWithRpIdFallback } from '../lib/passkeyFallback.js';

// Same passkey endpoints as Kvitt: one account and one passkey (RP ID shared by both apps).
function isCancelError(error) {
  return error?.name === 'AbortError'
    || error?.name === 'NotAllowedError'
    || String(error?.message || '').toLowerCase().includes('cancel');
}

let availabilityRequest = null;
function fetchAvailability() {
  availabilityRequest ??= get('/api/auth/passkey/available').catch((error) => {
    availabilityRequest = null;
    throw error;
  });
  return availabilityRequest;
}

export async function checkPasskeyAvailability() {
  if (!browserSupportsWebAuthn()) return false;
  return Boolean((await fetchAvailability()).available);
}

// A browser only accepts an RP ID equal to this host or a parent domain of it, so legacy
// RP IDs tied to Kvitt's own host (e.g. kvitt.example) are skipped here.
export function isUsableRpId(rpId, hostname = window.location.hostname) {
  return typeof rpId === 'string' && (hostname === rpId || hostname.endsWith(`.${rpId}`));
}

export async function getLegacyRpIds() {
  try {
    const data = await fetchAvailability();
    return Array.isArray(data.legacyRpIDs) ? data.legacyRpIDs.filter((rpId) => isUsableRpId(rpId)) : [];
  } catch {
    return [];
  }
}

async function loginAttempt(rpID) {
  const optionsResponse = await post('/api/auth/passkey/login/options', rpID ? { rp_id: rpID } : {});
  const response = await startAuthentication({ optionsJSON: optionsResponse.options });
  return post('/api/auth/passkey/login/verify', { requestId: optionsResponse.requestId, response });
}

export async function loginWithPasskey() {
  return runWithRpIdFallback([undefined, ...(await getLegacyRpIds())], loginAttempt, isCancelError);
}

export async function loginWithLegacyPasskey() {
  return runWithRpIdFallback(await getLegacyRpIds(), loginAttempt, isCancelError);
}

// These failures happen entirely in the browser, so the server only learns about them from this report.
export async function reportRegistrationError(error) {
  try {
    await post('/api/auth/passkey/register/client-error', { name: String(error?.name || 'Error') });
  } catch {
    // Reporting must never hide the original error.
  }
}

// A valid trip invite token is accepted as a registration token by the backend.
export async function registerWithPasskey(displayName, phone, registrationToken) {
  const optionsResponse = await post('/api/auth/passkey/register/options', {
    displayName,
    phone,
    registration_token: registrationToken,
  });
  let response;
  try {
    response = await startRegistration({ optionsJSON: optionsResponse.options });
  } catch (error) {
    void reportRegistrationError(error);
    throw error;
  }
  return post('/api/auth/passkey/register/verify', { requestId: optionsResponse.requestId, response });
}

// On iOS in a regular browser, the likely cause is the chosen passkey provider, not the browser.
export function needsAppleRegistrationHelp(error) {
  return error?.name === 'NotAllowedError'
    && isAppleMobile(navigator)
    && !isEmbeddedBrowser(navigator.userAgent, { standalone: navigator.standalone === true });
}

export function getPasskeyErrorMessage(error, mode) {
  if (mode === 'register' && error?.name === 'InvalidStateError') return t('auth.passkeyAlreadyRegistered');
  if (!isCancelError(error) && error?.message) return error.message;
  return mode === 'register' ? t('auth.passkeyRegistrationCancelled') : t('auth.passkeyLoginFailed');
}
