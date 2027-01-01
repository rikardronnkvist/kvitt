import 'dotenv/config';
import { createRequire } from 'node:module';
import express from 'express';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import { initializeDatabase } from './db/database.js';
import { getPublicSettings, getRegistrationAccessToken } from './utils/settings.js';
import { getCorsAllowedOrigins, getFrontendPublicOrigin, validatePublicOrigins } from './utils/public-origin.js';
import { configureLocalTripp, isDevboxEnabled } from './utils/devbox-mode.js';
import authRoutes from './routes/auth.js';
import groupRoutes from './routes/groups.js';
import expenseRoutes from './routes/expenses.js';
import settlementRoutes from './routes/settlements.js';
import adminRoutes from './routes/admin.js';
import inviteRoutes from './routes/invites.js';
import pushRoutes from './routes/push.js';
import { mountTrippRoutes } from './routes/tripp.js';
import oauthRoutes, { oauthApiRouter, oauthMetadataRouter } from './routes/oauth.js';
import { avatarDirectory, ensureAvatarDirectory } from './utils/avatar.js';
import { avatarIconDirectory } from './utils/avatar-icons.js';
import { configureTrustProxy } from './utils/trust-proxy.js';
import errorHandler from './middleware/error-handler.js';
import { startLinkCleanup } from './utils/link-cleanup.js';

const require = createRequire(import.meta.url);
const { version } = require('../package.json');

if (isDevboxEnabled() && process.argv.includes('--local-tripp')) {
  configureLocalTripp(process.env);
}

validatePublicOrigins();
initializeDatabase();
ensureAvatarDirectory();
startLinkCleanup();

const app = express();
const port = Number(process.env.PORT) || 3000;

// Avoid disclosing framework details via default response headers.
app.disable('x-powered-by');
configureTrustProxy(app);

const REGISTRATION_QUERY_MAX_LENGTH = 512;

function isAllowedRegistrationToken(value) {
  return /^[A-Za-z0-9._~-]{8,256}$/u.test(value);
}

function getSafeRegisterQuery(originalUrl) {
  const queryIndex = originalUrl.indexOf('?');
  if (queryIndex === -1) {
    return '';
  }

  const rawQuery = originalUrl.slice(queryIndex + 1).trim();
  if (!rawQuery || rawQuery.length > REGISTRATION_QUERY_MAX_LENGTH) {
    return '';
  }

  if (!rawQuery.includes('=')) {
    let decodedRaw = '';
    try {
      decodedRaw = decodeURIComponent(rawQuery);
    } catch {
      return '';
    }
    if (!isAllowedRegistrationToken(decodedRaw)) {
      return '';
    }
    return `?${encodeURIComponent(decodedRaw)}`;
  }

  const params = new URLSearchParams(rawQuery);
  const allowedKeys = ['token', 'invite', 'key'];
  for (const key of allowedKeys) {
    const value = params.get(key);
    if (!value) {
      continue;
    }
    if (!isAllowedRegistrationToken(value)) {
      return '';
    }
    return `?${key}=${encodeURIComponent(value)}`;
  }

  return '';
}

function getRegistrationUrl() {
  const token = getRegistrationAccessToken();
  if (!token) {
    return null;
  }

  return `${getFrontendPublicOrigin()}/register?${encodeURIComponent(token)}`;
}

function isSensitiveAuthAttempt(req) {
  if (req.method !== 'POST') {
    return false;
  }

  // Express routes ignore case and a trailing slash, so the limiter must too.
  const authPath = (req.path || '').toLowerCase().replace(/\/$/u, '');
  return (
    authPath === '/devbox/login'
    || authPath === '/devbox/register'
    || authPath === '/passkey/register/options'
    || authPath === '/passkey/register/verify'
    || authPath === '/passkey/register/client-error'
    || authPath === '/passkey/login/options'
    || authPath === '/passkey/login/verify'
    || authPath === '/passkey/mine/devbox'
    || authPath === '/qr-login'
    || /^\/passkey\/recover\/[^/]+\/(details|devbox|options|verify)$/.test(authPath)
    || /^\/qr-login\/[^/]+\/complete$/.test(authPath)
  );
}

const authRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: (req) => !isSensitiveAuthAttempt(req),
  message: { error: 'För många inloggnings- eller registreringsförsök. Försök igen om en minut.' },
});
const apiRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'För många anrop. Försök igen senare.' },
});
const adminRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'För många admin-anrop. Försök igen senare.' },
});

app.use(cors({
  origin: getCorsAllowedOrigins(),
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));
app.use(express.json({ limit: '2mb' }));
app.use('/uploads/avatar-icons', express.static(avatarIconDirectory, {
  dotfiles: 'deny',
  index: false,
  redirect: false,
  etag: true,
  maxAge: '30d',
}));
app.use('/uploads/avatars', express.static(avatarDirectory, {
  dotfiles: 'deny',
  index: false,
  redirect: false,
  etag: true,
  maxAge: '30d',
}));

app.get('/healthz', (_req, res) => {
  res.json({ status: 'ok' });
});

app.get(/^\/register(?:\/.*)?$/, (req, res) => {
  const safeQuery = getSafeRegisterQuery(req.originalUrl);
  return res.redirect(302, `${getFrontendPublicOrigin()}/register${safeQuery}`);
});

app.get('/api/settings', (_req, res) => {
  return res.json(getPublicSettings());
});

app.use(oauthMetadataRouter);
app.use('/oauth', oauthRoutes);
app.use('/api/oauth', oauthApiRouter);
app.use('/api/auth', authRateLimit, authRoutes);
app.use('/api/groups', apiRateLimit, groupRoutes);
app.use('/api/expenses', apiRateLimit, expenseRoutes);
app.use('/api/settlements', apiRateLimit, settlementRoutes);
app.use('/api/admin', adminRateLimit, adminRoutes);
app.use('/api/invite', apiRateLimit, inviteRoutes);
app.use('/api/push', apiRateLimit, pushRoutes);
const trippEnabled = mountTrippRoutes(app, apiRateLimit);

app.use((req, res) => {
  res.status(404).json({ error: `Hittade ingen route för ${req.method} ${req.originalUrl}` });
});

app.use(errorHandler);

app.listen(port, () => {
  const isDevMode = isDevboxEnabled();

  console.log(`Kvitt backend v${version} listening on port ${port}`);
  console.log(`Backend mode: ${isDevMode ? 'development' : 'production'}`);
  console.log(`Tripp module: ${trippEnabled ? 'enabled' : 'disabled'}`);
  const registrationUrl = getRegistrationUrl();
  if (registrationUrl) {
    console.log(`Registration URL: ${registrationUrl}`);
  }
});
