function validateOrigin(value, name) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must contain valid origins`);
  }

  if (!/^https?:\/\/[^/?#\\@,\s]+$/u.test(value)
    || url.username || url.password
    || (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost'))) {
    throw new Error(`${name} must contain HTTPS origins without paths or credentials (HTTP is allowed for localhost)`);
  }
  return url.origin;
}

function parseOrigins(value, name) {
  return value.split(',').map((entry) => validateOrigin(entry.trim(), name));
}

export function getPasskeyOrigins() {
  return parseOrigins(process.env.PASSKEY_ORIGIN || 'http://localhost:5173', 'PASSKEY_ORIGIN');
}

export function getCorsAllowedOrigins() {
  return process.env.CORS_ALLOWED_ORIGINS
    ? parseOrigins(process.env.CORS_ALLOWED_ORIGINS, 'CORS_ALLOWED_ORIGINS')
    : getPasskeyOrigins();
}

export function getFrontendPublicOrigin() {
  if (process.env.FRONTEND_PUBLIC_ORIGIN) {
    return validateOrigin(process.env.FRONTEND_PUBLIC_ORIGIN, 'FRONTEND_PUBLIC_ORIGIN');
  }
  if (process.env.PASSKEY_ORIGIN) {
    return getPasskeyOrigins()[0];
  }
  const frontendPort = Number(process.env.FRONTEND_PORT) || 5173;
  return validateOrigin(`http://localhost:${frontendPort}`, 'FRONTEND_PORT');
}

export function getTrippPublicOrigin() {
  return process.env.TRIPP_PUBLIC_ORIGIN
    ? validateOrigin(process.env.TRIPP_PUBLIC_ORIGIN, 'TRIPP_PUBLIC_ORIGIN')
    : null;
}

export function validatePublicOrigins() {
  getPasskeyOrigins();
  getCorsAllowedOrigins();
  getFrontendPublicOrigin();
  getTrippPublicOrigin();
}
