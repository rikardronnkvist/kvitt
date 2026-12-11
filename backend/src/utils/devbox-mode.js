export function isDevboxEnabled() {
  if (process.env.npm_lifecycle_event === 'dev') {
    return true;
  }

  return process.execArgv.some((arg) => arg === '--watch' || arg.startsWith('--watch='));
}

export function configureLocalTripp(env) {
  const trippOrigin = 'http://localhost:5174';
  env.TRIPP_ENABLED ||= 'true';
  env.TRIPP_PUBLIC_ORIGIN ||= trippOrigin;

  const passkeyOrigins = env.PASSKEY_ORIGIN || 'http://localhost:5173';
  env.PASSKEY_ORIGIN = passkeyOrigins.split(',').some((origin) => origin.trim() === trippOrigin)
    ? passkeyOrigins
    : `${passkeyOrigins},${trippOrigin}`;
}