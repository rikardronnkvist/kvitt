import fs from 'node:fs';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../web-push.js', () => ({ sendNotification: vi.fn().mockResolvedValue(undefined) }));

const databasePath = `./data/push-app-tests-${process.pid}.db`;
process.env.DB_PATH = databasePath;
process.env.JWT_SECRET = 'push-app-test-secret';
process.env.VAPID_PUBLIC_KEY = 'test-public';
process.env.VAPID_PRIVATE_KEY = 'test-private';
process.env.FRONTEND_PUBLIC_ORIGIN = 'https://kvitt.example';
process.env.TRIPP_PUBLIC_ORIGIN = 'https://tripp.example';

const { db, initializeDatabase } = await import('../../db/database.js');
const { signToken } = await import('../../auth/token.js');
const { default: pushRouter } = await import('../../routes/push.js');
const { default: expensesRouter } = await import('../../routes/expenses.js');
const { default: invitesRouter } = await import('../../routes/invites.js');
const { getSubscriptionsForUsers, sendPushNotification } = await import('../push.js');
const { sendNotification } = await import('../web-push.js');

let server;
let baseUrl;
let token;
const userId = 98001;

beforeAll(async () => {
  initializeDatabase();
  db.exec(`
    DROP TABLE push_subscriptions;
    CREATE TABLE push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id),
      endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    INSERT INTO users (id, full_name, user_handle, is_placeholder) VALUES (98001, 'Push user', 'push-user', 0);
    INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (98001, 'https://push.example/old', 'key', 'auth');
  `);
  initializeDatabase();
  token = signToken(db.prepare('SELECT * FROM users WHERE id = ?').get(userId));
  const app = express();
  app.use(express.json());
  app.use('/api/push', pushRouter);
  app.use('/api/expenses', expensesRouter);
  app.use('/api/invite', invitesRouter);
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(() => {
  vi.clearAllMocks();
  process.env.TRIPP_PUBLIC_ORIGIN = 'https://tripp.example';
});

afterAll(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  db.close();
  for (const suffix of ['', '-shm', '-wal']) fs.rmSync(`${databasePath}${suffix}`, { force: true });
});

async function subscribe(body) {
  return fetch(`${baseUrl}/api/push/subscribe`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('app-aware push subscriptions', () => {
  it('migrates existing rows with the Kvitt default and is idempotent', () => {
    expect(db.prepare("SELECT app FROM push_subscriptions WHERE endpoint = 'https://push.example/old'").get().app).toBe('kvitt');
    initializeDatabase();
    expect(db.prepare("SELECT app FROM push_subscriptions WHERE endpoint = 'https://push.example/old'").get().app).toBe('kvitt');
  });

  it('defaults to Kvitt, accepts Tripp on upsert, and rejects other apps', async () => {
    const body = { endpoint: 'https://push.example/new', keys: { p256dh: 'key', auth: 'auth' } };
    expect((await subscribe(body)).status).toBe(201);
    expect(db.prepare('SELECT app FROM push_subscriptions WHERE endpoint = ?').get(body.endpoint).app).toBe('kvitt');
    delete process.env.TRIPP_PUBLIC_ORIGIN;
    expect((await subscribe({ ...body, app: 'tripp' })).status).toBe(201);
    expect(db.prepare('SELECT app FROM push_subscriptions WHERE endpoint = ?').get(body.endpoint).app).toBe('tripp');
    const invalid = await subscribe({ ...body, app: 'evil' });
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).details.fieldErrors.app).toEqual(['Ogiltig app för prenumerationen.']);
    expect(getSubscriptionsForUsers([userId], 'kvitt').every((item) => item.app === 'kvitt')).toBe(true);
    expect(getSubscriptionsForUsers([userId], 'tripp').map((item) => item.endpoint)).toContain(body.endpoint);
  });

  it('resolves click URLs for each app and skips unconfigured Tripp or unsafe paths', async () => {
    const subscription = { endpoint: 'https://push.example/endpoint', p256dh: 'key', auth: 'auth' };
    await sendPushNotification({ ...subscription, app: 'kvitt' }, { url: '/groups/test' });
    await sendPushNotification({ ...subscription, app: 'tripp' }, { url: '/trips/test' });
    expect(JSON.parse(sendNotification.mock.calls[0][1]).url).toBe('https://kvitt.example/groups/test');
    expect(JSON.parse(sendNotification.mock.calls[1][1]).url).toBe('https://tripp.example/trips/test');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await sendPushNotification({ ...subscription, app: 'tripp' }, { url: '//evil.example/' });
    delete process.env.TRIPP_PUBLIC_ORIGIN;
    await sendPushNotification({ ...subscription, app: 'tripp' }, { url: '/trips/test' });
    expect(sendNotification).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });

  it('sends existing expense and membership notifications only to Kvitt subscriptions', async () => {
    db.prepare("INSERT INTO users (id, full_name, user_handle, is_placeholder) VALUES (98002, 'Recipient', 'push-recipient', 0), (98003, 'New member', 'push-joiner', 0)").run();
    const groupId = Number(db.prepare("INSERT INTO groups (name, slug, created_by) VALUES ('Push group', 'push-group', ?)").run(userId).lastInsertRowid);
    db.prepare('INSERT INTO group_members (group_id, user_id) VALUES (?, ?), (?, ?)').run(groupId, userId, groupId, 98002);
    const insert = db.prepare('INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, app) VALUES (?, ?, ?, ?, ?)');
    insert.run(98002, 'https://push.example/recipient-kvitt', 'key', 'auth', 'kvitt');
    insert.run(98002, 'https://push.example/recipient-tripp', 'key', 'auth', 'tripp');
    const category = db.prepare('SELECT id FROM expense_categories LIMIT 1').get();
    const expense = await fetch(`${baseUrl}/api/expenses/${groupId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Food', amount: 100, category_id: category.id, paid_by_user_id: userId }),
    });
    expect(expense.status).toBe(201);
    expect(sendNotification.mock.calls.map(([subscription]) => subscription.endpoint)).toEqual(['https://push.example/recipient-kvitt']);

    vi.clearAllMocks();
    db.prepare("INSERT INTO group_invites (group_id, token, created_by, expires_at) VALUES (?, 'push-invite', ?, datetime('now', '+1 day'))").run(groupId, userId);
    const joinerToken = signToken(db.prepare('SELECT * FROM users WHERE id = 98003').get());
    const join = await fetch(`${baseUrl}/api/invite/push-invite/accept`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${joinerToken}`, 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(join.status).toBe(200);
    const endpoints = sendNotification.mock.calls.map(([subscription]) => subscription.endpoint);
    expect(endpoints).toContain('https://push.example/recipient-kvitt');
    expect(endpoints).not.toContain('https://push.example/recipient-tripp');
  });
});
