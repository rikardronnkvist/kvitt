import { renderSVG } from 'uqr';

const QR_LOGIN_PATH_PATTERN = /^\/qr-login\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function extractQrLoginPath(value) {
  try {
    const parsed = new URL(String(value || '').trim(), window.location.origin);
    return QR_LOGIN_PATH_PATTERN.test(parsed.pathname) ? parsed.pathname : null;
  } catch {
    return null;
  }
}

export function getQrLoginReturnPath(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f]/u.test(value)) {
    return '/';
  }

  const url = new URL(value, 'https://kvitt.invalid');
  if (url.origin !== 'https://kvitt.invalid' || /^\/qr-login(?:\/|$)/i.test(url.pathname)) {
    return '/';
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

export function createQrDataUrl(value) {
  const svg = renderSVG(String(value), {
    ecc: 'M',
    border: 1,
    pixelSize: 10,
    blackColor: '#0f172a',
    whiteColor: '#ffffff',
  });
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
