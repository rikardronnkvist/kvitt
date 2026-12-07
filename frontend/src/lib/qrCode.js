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
export function createQrDataUrl(value) {
  try {
    const svg = renderSVG(String(value), {
      ecc: 'M',
      border: 1,
      pixelSize: 10,
      blackColor: '#0f172a',
      whiteColor: '#ffffff',
    });
    return Promise.resolve(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
  } catch (error) {
    return Promise.reject(error);
  }
}
