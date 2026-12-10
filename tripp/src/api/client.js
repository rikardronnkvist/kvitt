import { t } from '../lib/i18n.js';
import { clearToken, getToken, rememberAfterLogin } from '../lib/session.js';
import { buildSafeApiUrl } from './safeUrl.js';

function redirectToLogin() {
  clearToken();
  if (window.location.pathname !== '/login') {
    rememberAfterLogin(window.location.pathname);
    window.location.href = '/login';
  }
}

async function request(url, options = {}) {
  const safeUrl = buildSafeApiUrl(url, window.location.origin);
  if (!safeUrl) throw new Error(t('common.genericError'));

  const token = getToken();
  let response;
  try {
    response = await fetch(safeUrl, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      },
    });
  } catch (error) {
    throw new Error(t('common.genericError'), { cause: error });
  }

  if (response.status === 401 && token) {
    redirectToLogin();
    throw new Error(t('auth.sessionExpired'));
  }

  if (!response.ok) {
    let message = t('common.genericError');
    try {
      const data = await response.json();
      if (typeof data.error === 'string' && data.error) message = data.error;
    } catch {
      // Keep the generic message when the body is not JSON.
    }
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  return response.status === 204 ? null : response.json();
}

export const get = (url) => request(url);
export const post = (url, body = {}) => request(url, { method: 'POST', body: JSON.stringify(body) });
export const put = (url, body = {}) => request(url, { method: 'PUT', body: JSON.stringify(body) });
export const patch = (url, body = {}) => request(url, { method: 'PATCH', body: JSON.stringify(body) });
export const del = (url) => request(url, { method: 'DELETE' });
