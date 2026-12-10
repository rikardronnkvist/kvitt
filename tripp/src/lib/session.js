const TOKEN_KEY = 'tripp_token';
const AFTER_LOGIN_KEY = 'tripp_after_login';

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (token) => localStorage.setItem(TOKEN_KEY, token);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

function decodeBase64UrlUtf8(base64Url) {
  const normalized = base64Url.replaceAll('-', '+').replaceAll('_', '/');
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
  const bytes = Uint8Array.from(atob(padded), (character) => character.codePointAt(0) || 0);
  return new TextDecoder().decode(bytes);
}

export function getCurrentUserId() {
  const token = getToken();
  if (!token) return null;
  try {
    return Number(JSON.parse(decodeBase64UrlUtf8(token.split('.')[1])).id) || null;
  } catch {
    return null;
  }
}

// Only same-app relative paths are stored, so a crafted value can never redirect off-site.
export function rememberAfterLogin(path) {
  if (typeof path === 'string' && /^\/(?!\/)[\w\-/]*$/u.test(path)) {
    sessionStorage.setItem(AFTER_LOGIN_KEY, path);
  }
}

export function consumeAfterLogin() {
  const path = sessionStorage.getItem(AFTER_LOGIN_KEY);
  sessionStorage.removeItem(AFTER_LOGIN_KEY);
  return path && /^\/(?!\/)[\w\-/]*$/u.test(path) ? path : '/';
}
