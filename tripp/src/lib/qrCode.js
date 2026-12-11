import { renderSVG } from 'uqr';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UUID_PATTERN = new RegExp(`^${UUID}$`, 'iu');
const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u;
const TRIP_INVITE_PATTERN = /^[A-Za-z0-9_-]{16,64}$/u;
const GROUP_INVITE_PATTERN = /^[A-Za-z0-9_-]{8,200}$/u;

export function isQrLoginToken(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export function parseScannedCode(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (GROUP_INVITE_PATTERN.test(raw)) return { type: 'invite', token: raw };
  try {
    const url = new URL(raw, 'https://tripp.invalid');
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    const parts = url.pathname.split('/');
    if (parts.length !== 3) return null;
    const [, kind, token] = parts;
    if (kind === 'join' && TRIP_INVITE_PATTERN.test(token)) return { type: 'trip', token };
    if (kind === 'invite' && GROUP_INVITE_PATTERN.test(token)) return { type: 'group', token };
    if (kind === 'qr-login' && isQrLoginToken(token)) return { type: 'login', token };
    return null;
  } catch {
    return null;
  }
}

export function isValidQrSession(session) {
  if (!isQrLoginToken(session?.token) || !isQrLoginToken(session?.claimSecret) || session.token === session.claimSecret) return false;
  try {
    const url = new URL(session.loginUrl);
    return (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost'))
      && !url.username && !url.password
      && url.pathname === `/qr-login/${session.token}` && !url.search && !url.hash;
  } catch {
    return false;
  }
}

export function createQrDataUrl(value) {
  const svg = renderSVG(value, { ecc: 'M', border: 1, pixelSize: 10, blackColor: '#0f172a', whiteColor: '#ffffff' });
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export async function verifyQrLoginJwt(jwt, fetchImpl = fetch) {
  if (typeof jwt !== 'string' || jwt.length > 4096 || !JWT_PATTERN.test(jwt)) return false;
  const response = await fetchImpl('/api/auth/me', { headers: { Authorization: `Bearer ${jwt}` } });
  if (!response.ok) return false;
  const data = await response.json();
  return Number.isSafeInteger(data?.user?.id) && data.user.id > 0;
}
