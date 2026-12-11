import { get, post } from '../api/client.js';
import { setToken } from './session.js';
import { t } from './i18n.js';

export async function getDevboxUsers() {
  let data;
  try {
    data = await get('/api/auth/devbox/users');
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
  if (!Array.isArray(data?.users)) throw new Error(t('auth.loadDevUsersFailed'));
  return data.users;
}

export async function loginWithDevbox(userId) {
  const data = await post('/api/auth/devbox/login', { user_id: userId });
  if (typeof data?.token !== 'string' || !data.token) throw new Error(t('auth.loginDevUserFailed'));
  setToken(data.token);
}
