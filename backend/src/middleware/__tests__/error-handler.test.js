import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

process.env.DB_PATH = ':memory:';
const { db, initializeDatabase } = await import('../../db/database.js');
const { default: errorHandler } = await import('../error-handler.js');

const actorId = 97001;
let consoleError;

function request(overrides = {}) {
  return {
    method: 'DELETE',
    originalUrl: '/api/admin/users/16?token=query-secret',
    route: { path: '/users/:id' },
    params: { id: '16' },
    query: { token: 'query-secret' },
    body: { password: 'body-secret' },
    headers: { authorization: 'Bearer auth-secret', cookie: 'session=cookie-secret' },
    user: { id: actorId },
    ip: '192.0.2.1',
    ...overrides,
  };
}

function response() {
  return { status: vi.fn().mockReturnThis(), json: vi.fn(), headersSent: false };
}

beforeAll(() => {
  initializeDatabase();
  db.prepare("INSERT INTO users (id, full_name, user_handle) VALUES (?, 'Test Admin', 'error-handler-admin')").run(actorId);
});

beforeEach(() => {
  db.exec('DELETE FROM activity_logs');
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());
afterAll(() => db.close());

describe('central error logging', () => {
  it('records server errors in both logs with the mounted route template', () => {
    const res = response();
    errorHandler(new RangeError('Too many parameter values were provided'), request(), res, vi.fn());

    expect(res.status).toHaveBeenCalledWith(500);
    const metadata = {
      method: 'DELETE',
      route: '/api/admin/users/:id',
      status: 500,
      error: 'Too many parameter values were provided',
      error_name: 'RangeError',
    };
    expect(consoleError).toHaveBeenCalledWith('Request failed', expect.objectContaining({
      ...metadata,
      stack: expect.stringContaining('RangeError: Too many parameter values were provided'),
    }));
    const activity = db.prepare('SELECT * FROM activity_logs').get();
    expect(activity).toMatchObject({ event_type: 'request.failed', actor_user_id: actorId, entity_type: 'request' });
    expect(JSON.parse(activity.metadata_json)).toEqual(metadata);
    expect(res.json).toHaveBeenCalledWith({ error: 'Too many parameter values were provided' });
  });

  it('redacts request values if an exception message echoes them', () => {
    errorHandler(
      new Error('body-secret query-secret auth-secret cookie-secret 123456'),
      request({ body: { password: 'body-secret', pin: 123456, malformed: '\uD800' } }),
      response(),
      vi.fn(),
    );
    const activity = db.prepare('SELECT metadata_json FROM activity_logs').get();
    expect(JSON.parse(activity.metadata_json).error).toBe('[redacted] [redacted] [redacted] [redacted] [redacted]');
    const output = JSON.stringify(consoleError.mock.calls);
    for (const secret of ['body-secret', 'query-secret', 'auth-secret', 'cookie-secret', '123456']) {
      expect(output).not.toContain(secret);
      expect(activity.metadata_json).not.toContain(secret);
    }
  });

  it('preserves invalid JSON responses without persisting a server error or logging parser input', () => {
    const error = Object.assign(new SyntaxError('Invalid body-secret'), { body: 'body-secret' });
    const res = response();
    errorHandler(error, request({ route: undefined }), res, vi.fn());

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'Ogiltig JSON i förfrågan.' });
    expect(db.prepare('SELECT COUNT(*) AS count FROM activity_logs').get().count).toBe(0);
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain('body-secret');
  });

  it('still logs the original failure and returns an error when activity persistence fails', () => {
    vi.spyOn(db, 'prepare').mockImplementation(() => { throw new Error('Database unavailable'); });
    const res = response();
    errorHandler(new Error('Original failure'), request(), res, vi.fn());

    expect(consoleError).toHaveBeenCalledWith('Request failed', expect.objectContaining({ error: 'Original failure' }));
    expect(consoleError).toHaveBeenCalledWith('Failed to persist activity log', expect.any(Error));
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: 'Original failure' });
  });
});
