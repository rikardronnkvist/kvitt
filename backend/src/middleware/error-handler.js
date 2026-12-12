import { resolveRequestIp, tryLogActivity } from '../utils/activity-log.js';
import { errorMessages } from '../i18n/sv-se.js';

function getRequestRoute(req) {
  const route = req.route?.path;
  if (typeof route !== 'string') return null;
  const path = req.originalUrl.split('?')[0];
  const routeSegments = route.split('/').filter(Boolean).length;
  const base = routeSegments ? path.split('/').slice(0, -routeSegments).join('/') : path.replace(/\/$/u, '');
  return `${base}${route}`;
}

function redactRequestValues(message, req) {
  const values = [];
  const collect = (value) => {
    if (typeof value === 'string' && value) values.push(value);
    else if (typeof value === 'number') values.push(String(value));
    else if (value && typeof value === 'object') Object.values(value).forEach(collect);
  };
  collect(req.body);
  collect(req.query);
  collect(req.params);
  collect(req.headers?.authorization);
  collect(req.headers?.authorization?.replace(/^Bearer\s+/iu, ''));
  for (const cookie of (req.headers?.cookie || '').split(';')) {
    collect(cookie.slice(cookie.indexOf('=') + 1).trim());
  }
  const variants = [...new Set(values.flatMap((value) => [value, encodeURIComponent(value.toWellFormed())]))]
    .sort((a, b) => b.length - a.length);
  return variants.reduce((text, value) => text.replaceAll(value, '[redacted]'), message);
}

export default function errorHandler(error, req, res, next) {
  const invalidJson = error instanceof SyntaxError && 'body' in error;
  const status = invalidJson ? 400 : error.status || 500;
  const metadata = {
    method: req.method,
    route: getRequestRoute(req),
    status,
    error: redactRequestValues(invalidJson ? errorMessages.invalidJson : error.message || errorMessages.internalError, req),
    error_name: error.name || 'Error',
    ...(error.code ? { error_code: error.code } : {}),
  };

  console.error('Request failed', {
    ...metadata,
    ...(error.stack ? { stack: redactRequestValues(error.stack, req) } : {}),
  });
  if (status >= 500) {
    tryLogActivity({
      eventType: 'request.failed',
      action: 'error',
      actorUserId: req.user?.id,
      entityType: 'request',
      metadata,
      ipAddress: resolveRequestIp(req),
    });
  }

  if (res.headersSent) return next(error);
  return res.status(status).json({
    error: invalidJson ? errorMessages.invalidJson : error.message || errorMessages.internalError,
  });
}
