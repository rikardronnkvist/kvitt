import { isValidInviteToken } from './inviteToken.js';

export const PENDING_INVITE_TOKEN_KEY = 'pending_invite_token';
export const OAUTH_REQUEST_HANDLE_KEY = 'oauth_request_handle';
export const ACCOUNT_DESTINATION_KEY = 'account_destination';

const OAUTH_REQUEST_HANDLE_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const ACCOUNT_DESTINATIONS = new Set(['profile', 'passkeys', 'apps']);

export function getAccountDestination(search) {
  const params = new URLSearchParams(search);
  const values = params.getAll('account');
  return values.length === 1 && ACCOUNT_DESTINATIONS.has(values[0]) ? values[0] : null;
}

export function rememberAccountDestination(search) {
  const destination = getAccountDestination(search);
  if (destination) sessionStorage.setItem(ACCOUNT_DESTINATION_KEY, destination);
}

export function isValidOAuthRequestHandle(value) {
  return typeof value === 'string' && OAUTH_REQUEST_HANDLE_PATTERN.test(value);
}

export function getOAuthRequestHandle(search, parameter = 'oauth_request') {
  if (typeof search !== 'string') return null;
  const params = new URLSearchParams(search);
  const entries = [...params.entries()];
  if (entries.length !== 1 || entries[0][0] !== parameter) return null;
  return isValidOAuthRequestHandle(entries[0][1]) ? entries[0][1] : null;
}

export function rememberOAuthRequestHandle(handle) {
  if (!isValidOAuthRequestHandle(handle)) return false;
  sessionStorage.setItem(OAUTH_REQUEST_HANDLE_KEY, handle);
  return true;
}

export function clearOAuthRequestHandle() {
  sessionStorage.removeItem(OAUTH_REQUEST_HANDLE_KEY);
}

export function buildOAuthLoginPath(handle) {
  if (!rememberOAuthRequestHandle(handle)) return '/login';
  return `/login?oauth_request=${encodeURIComponent(handle)}`;
}

function consumePendingOAuthPath(search) {
  const queryHandle = getOAuthRequestHandle(search);
  const storedHandle = sessionStorage.getItem(OAUTH_REQUEST_HANDLE_KEY);
  clearOAuthRequestHandle();
  const handle = queryHandle || (isValidOAuthRequestHandle(storedHandle) ? storedHandle : null);
  return handle ? `/oauth/authorize?request=${encodeURIComponent(handle)}` : null;
}

export function getInviteTokenFromSearch(search) {
  const tokens = new URLSearchParams(search).getAll('invite');
  return tokens.length === 1 && isValidInviteToken(tokens[0]) ? tokens[0] : null;
}

function consumePendingInvitePath(search) {
  const storedInvite = sessionStorage.getItem(PENDING_INVITE_TOKEN_KEY);
  const pendingInvite = getInviteTokenFromSearch(search)
    || (isValidInviteToken(storedInvite) ? storedInvite : null);
  sessionStorage.removeItem(PENDING_INVITE_TOKEN_KEY);
  if (pendingInvite) {
    return `/invite/${encodeURIComponent(pendingInvite)}`;
  }
  return null;
}

export function navigateAfterLogin(
  navigate,
  options = {},
  search = globalThis.location?.search || '',
) {
  const account = getAccountDestination(search) || sessionStorage.getItem(ACCOUNT_DESTINATION_KEY);
  sessionStorage.removeItem(ACCOUNT_DESTINATION_KEY);
  const accountPath = ACCOUNT_DESTINATIONS.has(account) ? `/?account=${account}` : null;
  const destination = consumePendingOAuthPath(search) ?? consumePendingInvitePath(search) ?? accountPath ?? '/';
  navigate(destination, options);
}
