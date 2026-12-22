import fs from 'node:fs';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const databasePath = `./data/group-route-tests-${process.pid}.db`;
process.env.DB_PATH = databasePath;
process.env.JWT_SECRET = 'group-route-test-secret';

const { db, initializeDatabase } = await import('../../db/database.js');
const { signToken } = await import('../../auth/token.js');
const { default: groupsRouter } = await import('../groups.js');
const { default: adminRouter } = await import('../admin.js');
const { default: passkeyRouter } = await import('../../auth/passkey.routes.js');
const { groupMembershipMessages } = await import('../../i18n/sv-se.js');
const { default: authMiddleware } = await import('../../middleware/auth.js');
const { requireGroupMember } = await import('../../middleware/group-membership.js');

const userId = 93001;
const otherUserId = 93002;
let server;
let baseUrl;
let sessionToken;
let groupAId;
let groupBId;

function insertGroup(name, createdAt) {
  const result = db.prepare(`
    INSERT INTO groups (name, slug, created_by, created_at)
    VALUES (?, ?, ?, ?)
  `).run(name, name.toLowerCase().replaceAll(' ', '-'), userId, createdAt);
  const groupId = Number(result.lastInsertRowid);
  db.prepare('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)').run(groupId, userId);
  db.prepare('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)').run(groupId, otherUserId);
  return groupId;
}

function insertExpense(groupId, occurredAt, paidByUserId = userId) {
  db.prepare(`
    INSERT INTO expenses (group_id, title, amount, paid_by_user_id, occurred_at, created_at)
    VALUES (?, 'Testutgift', 100, ?, ?, ?)
  `).run(groupId, paidByUserId, occurredAt, occurredAt);
}

function insertActivity(groupId, actorUserId, createdAt, eventType = 'expense.created') {
  db.prepare(`
    INSERT INTO activity_logs (
      event_type, action, actor_user_id, group_id, entity_type, created_at
    )
    VALUES (?, 'create', ?, ?, 'expense', ?)
  `).run(eventType, actorUserId, groupId, createdAt);
}

async function listGroups() {
  const response = await fetch(`${baseUrl}/api/groups`, {
    headers: { Authorization: ['Bearer', sessionToken].join(' ') },
  });
  expect(response.status).toBe(200);
  return response.json();
}

async function createGroup(body) {
  const response = await fetch(`${baseUrl}/api/groups`, {
    method: 'POST',
    headers: {
      Authorization: ['Bearer', sessionToken].join(' '),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

beforeAll(async () => {
  initializeDatabase();
  const app = express();
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 100,
  });
  app.use(limiter);
  app.use(express.json());
  app.use('/api/groups', groupsRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/auth/passkey', passkeyRouter);
  app.get('/test/:groupKey', authMiddleware, requireGroupMember('groupKey'), (req, res) => res.json({ groupId: req.groupId }));
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(() => {
  db.exec(`
    DELETE FROM trips;
    DELETE FROM activity_logs;
    DELETE FROM expense_splits;
    DELETE FROM settlements;
    DELETE FROM expenses;
    DELETE FROM group_members;
    DELETE FROM groups;
    DELETE FROM users;
  `);
  db.prepare(`
    INSERT INTO users (id, full_name, user_handle, is_placeholder)
    VALUES (?, 'Route User', 'route-user', 0)
  `).run(userId);
  db.prepare(`
    INSERT INTO users (id, full_name, user_handle, is_placeholder)
    VALUES (?, 'Other User', 'other-user', 0)
  `).run(otherUserId);
  db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(userId);
  groupAId = insertGroup('Grupp A', '2026-01-01 10:00:00');
  groupBId = insertGroup('Grupp B', '2026-01-02 10:00:00');
  sessionToken = signToken(db.prepare('SELECT * FROM users WHERE id = ?').get(userId));
});

afterAll(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  db.close();
  for (const suffix of ['', '-shm', '-wal']) {
    fs.rmSync(`${databasePath}${suffix}`, { force: true });
  }
});

describe('admin recovery links', () => {
  it('lets a user without passkeys register one using a single-use recovery link', async () => {
    db.prepare('UPDATE users SET phone = ? WHERE id = ?').run('0701234567', otherUserId);
    const request = (path, body = {}, token) => fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    const linkPath = `/api/admin/users/${otherUserId}/recovery-link`;
    const nonAdminToken = signToken(db.prepare('SELECT * FROM users WHERE id = ?').get(otherUserId));
    expect((await request(linkPath, {}, nonAdminToken)).status).toBe(403);

    const first = await request(linkPath, {}, sessionToken);
    expect(first.status).toBe(200);
    const firstToken = new URL((await first.json()).url).searchParams.get('token');
    const second = await request(linkPath, {}, sessionToken);
    expect(second.status).toBe(200);
    const token = new URL((await second.json()).url).searchParams.get('token');
    expect((await request(`/api/auth/passkey/recover/${firstToken}/options`)).status).toBe(410);
    expect((await request(`/api/auth/passkey/recover/${firstToken}/details`)).status).toBe(410);
    const previousPhoneEnabled = process.env.KVITT_PHONE_ENABLED;
    try {
      process.env.KVITT_PHONE_ENABLED = 'true';
      const details = await request(`/api/auth/passkey/recover/${token}/details`);
      expect(details.headers.get('cache-control')).toBe('no-store');
      expect(await details.json()).toEqual({
        confirmation_required: true, devbox_available: false, full_name: 'Other User', phone_enabled: true, phone: '0701234567',
      });
      process.env.KVITT_PHONE_ENABLED = 'false';
      expect(await (await request(`/api/auth/passkey/recover/${token}/details`)).json()).toEqual({
        confirmation_required: true, devbox_available: false, full_name: 'Other User', phone_enabled: false,
      });
    } finally {
      if (previousPhoneEnabled === undefined) delete process.env.KVITT_PHONE_ENABLED;
      else process.env.KVITT_PHONE_ENABLED = previousPhoneEnabled;
    }

    const optionsResponse = await request(`/api/auth/passkey/recover/${token}/options`);
    expect(optionsResponse.status).toBe(200);
    const { requestId, options } = await optionsResponse.json();
    expect(options.excludeCredentials).toEqual([]);
    for (const confirmDetails of [undefined, false]) {
      const denied = await request(`/api/auth/passkey/recover/${token}/verify`, { requestId, response: {}, confirmDetails });
      expect(denied.status).toBe(400);
      expect((await denied.json()).error).toBe('Bekräfta dina uppgifter innan du registrerar en passkey.');
    }
    const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = publicKey.export({ format: 'jwk' });
    const credentialId = randomBytes(32);
    const cose = Buffer.concat([
      Buffer.from('a5010203262001215820', 'hex'), Buffer.from(jwk.x, 'base64url'),
      Buffer.from('225820', 'hex'), Buffer.from(jwk.y, 'base64url'),
    ]);
    const rpId = options.rp.id;
    const origin = process.env.PASSKEY_ORIGIN?.split(',')[0].trim() || 'http://localhost:5173';
    const authData = Buffer.concat([
      createHash('sha256').update(rpId).digest(),
      Buffer.from([0x45, 0, 0, 0, 0]), Buffer.alloc(16), Buffer.from([0, credentialId.length]), credentialId, cose,
    ]);
    const response = {
      id: credentialId.toString('base64url'),
      rawId: credentialId.toString('base64url'),
      type: 'public-key',
      response: {
        clientDataJSON: Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: options.challenge, origin })).toString('base64url'),
        attestationObject: Buffer.from(isoCBOR.encode(new Map([
          ['fmt', 'none'], ['attStmt', new Map()], ['authData', new Uint8Array(authData)],
        ]))).toString('base64url'),
      },
    };
    const verify = await request(`/api/auth/passkey/recover/${token}/verify`, { requestId, response, confirmDetails: true });
    expect(verify.status).toBe(201);
    expect((await verify.json()).user.id).toBe(otherUserId);
    expect(db.prepare('SELECT COUNT(*) AS count FROM passkeys WHERE user_id = ?').get(otherUserId).count).toBe(1);
    expect((await request(`/api/auth/passkey/recover/${token}/options`)).status).toBe(410);
    expect((await request(`/api/auth/passkey/recover/${token}/details`)).status).toBe(410);
  });

  it('does not request confirmation or expose personal details when a passkey already exists', async () => {
    db.prepare("INSERT INTO passkeys (user_id, credential_id, public_key, device_type) VALUES (?, 'existing-key', 'key', 'singleDevice')").run(otherUserId);
    const link = await fetch(`${baseUrl}/api/admin/users/${otherUserId}/recovery-link`, {
      method: 'POST', headers: { Authorization: `Bearer ${sessionToken}` },
    });
    expect(link.status).toBe(200);
    const token = new URL((await link.json()).url).searchParams.get('token');
    const details = await fetch(`${baseUrl}/api/auth/passkey/recover/${token}/details`, { method: 'POST' });
    expect(await details.json()).toEqual({ confirmation_required: false, devbox_available: false });
  });

  it('creates a test passkey through a confirmed recovery link only in Devbox', async () => {
    const request = (path, body = {}, token) => fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    const link = await request(`/api/admin/users/${otherUserId}/recovery-link`, {}, sessionToken);
    const token = new URL((await link.json()).url).searchParams.get('token');
    const path = `/api/auth/passkey/recover/${token}/devbox`;
    const previousMode = process.env.npm_lifecycle_event;
    try {
      process.env.npm_lifecycle_event = 'test';
      expect((await request(path, { confirmDetails: true })).status).toBe(404);
      expect(db.prepare('SELECT COUNT(*) AS count FROM passkeys WHERE user_id = ?').get(otherUserId).count).toBe(0);
      process.env.npm_lifecycle_event = 'dev';
      const details = await request(`/api/auth/passkey/recover/${token}/details`);
      expect((await details.json()).devbox_available).toBe(true);
      expect((await request(path, {})).status).toBe(400);
      const recovered = await request(path, { confirmDetails: true });
      expect(recovered.status).toBe(201);
      const { user, token: session } = await recovered.json();
      expect(user.id).toBe(otherUserId);
      expect(session).toBeTruthy();
      const passkey = db.prepare('SELECT name, public_key, rp_id FROM passkeys WHERE user_id = ?').get(otherUserId);
      expect(passkey.name).toMatch(/Devbox/);
      expect(Buffer.from(passkey.public_key, 'base64url')).toEqual(Buffer.from([0xff]));
      expect(passkey.rp_id).toBeTruthy();
      expect((await request(path, { confirmDetails: true })).status).toBe(410);
      expect((await request('/api/auth/passkey/recover/invalid/devbox', { confirmDetails: true })).status).toBe(410);
      expect(db.prepare("SELECT COUNT(*) AS count FROM activity_logs WHERE event_type = 'auth.passkey.created' AND target_user_id = ?").get(otherUserId).count).toBe(1);
    } finally {
      if (previousMode === undefined) delete process.env.npm_lifecycle_event;
      else process.env.npm_lifecycle_event = previousMode;
    }
  });

  it('keeps recovery disabled for placeholder members', async () => {
    db.prepare("INSERT INTO users (id, full_name, user_handle, is_placeholder) VALUES (93003, 'Placeholder', 'placeholder', 1)").run();
    const headers = { Authorization: `Bearer ${sessionToken}` };
    const users = await (await fetch(`${baseUrl}/api/admin/users`, { headers })).json();
    expect(users.find((user) => user.id === otherUserId)).toMatchObject({ is_placeholder: false, passkey_count: 0 });
    expect(users.find((user) => user.id === 93003)).toMatchObject({ is_placeholder: true, passkey_count: 0 });
    expect((await fetch(`${baseUrl}/api/admin/users/93003/recovery-link`, { method: 'POST', headers })).status).toBe(404);
  });
});

describe('Devbox profile passkeys', () => {
  it('creates a marked passkey for the authenticated user only in Devbox', async () => {
    const request = (token, body = {}) => fetch(`${baseUrl}/api/auth/passkey/mine/devbox`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    const previousMode = process.env.npm_lifecycle_event;
    try {
      process.env.npm_lifecycle_event = 'test';
      expect((await (await fetch(`${baseUrl}/api/auth/passkey/available`)).json()).devbox_available).toBe(false);
      expect((await request(sessionToken)).status).toBe(404);
      process.env.npm_lifecycle_event = 'dev';
      expect((await (await fetch(`${baseUrl}/api/auth/passkey/available`)).json()).devbox_available).toBe(true);
      expect((await request()).status).toBe(401);
      const response = await request(sessionToken, { user_id: otherUserId });
      expect(response.status).toBe(201);
      const result = await response.json();
      expect(result.user.id).toBe(userId);
      const passkey = db.prepare('SELECT id, name, public_key FROM passkeys WHERE user_id = ?').get(userId);
      expect(passkey.name).toMatch(/Devbox/);
      expect(Buffer.from(passkey.public_key, 'base64url')).toEqual(Buffer.from([0xff]));
      expect(db.prepare('SELECT COUNT(*) AS count FROM passkeys WHERE user_id = ?').get(otherUserId).count).toBe(0);
      const profile = await fetch(`${baseUrl}/api/auth/passkey/mine`, { headers: { Authorization: `Bearer ${result.token}` } });
      expect(profile.status).toBe(200);
      expect((await profile.json()).passkeys).toEqual([expect.objectContaining({ id: passkey.id, name: passkey.name })]);
      expect(passkey.name).toBe(`Devbox #${passkey.id} (inte en riktig Passkey)`);
      expect((await request(result.token)).status).toBe(201);
      const passkeys = db.prepare('SELECT id, name FROM passkeys WHERE user_id = ? ORDER BY id').all(userId);
      expect(passkeys).toHaveLength(2);
      expect(passkeys[1].name).toBe(`Devbox #${passkeys[1].id} (inte en riktig Passkey)`);
      expect(passkeys[1].name).not.toBe(passkeys[0].name);
    } finally {
      if (previousMode === undefined) delete process.env.npm_lifecycle_event;
      else process.env.npm_lifecycle_event = previousMode;
    }
  });
});

describe('admin user list', () => {
  it('sorts users by their latest logged activity, with inactive users last', async () => {
    db.prepare("UPDATE users SET created_at = '2026-01-02 00:00:00' WHERE id = ?").run(userId);
    db.prepare("UPDATE users SET created_at = '2026-01-03 00:00:00' WHERE id = ?").run(otherUserId);
    db.prepare(`
      INSERT INTO users (id, full_name, user_handle, created_at) VALUES
        (93003, 'Inactive First', 'inactive-first', '2026-01-01 00:00:00'),
        (93004, 'Inactive Second', 'inactive-second', '2026-01-04 00:00:00'),
        (93005, 'Same Activity', 'same-activity', '2026-01-01 00:00:00')
    `).run();
    insertActivity(groupAId, otherUserId, '2026-01-05 00:00:00');
    insertActivity(groupAId, userId, '2026-01-06 00:00:00');
    insertActivity(groupAId, otherUserId, '2026-01-07 00:00:00');
    insertActivity(groupAId, 93005, '2026-01-06 00:00:00');
    db.prepare(`
      INSERT INTO activity_logs (event_type, action, actor_user_id, target_user_id, entity_type, created_at)
      VALUES ('admin.user.updated', 'update', ?, 93004, 'user', '2026-01-08 00:00:00')
    `).run(otherUserId);

    const response = await fetch(`${baseUrl}/api/admin/users`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    expect(response.status).toBe(200);
    expect((await response.json()).map((user) => user.id)).toEqual([
      otherUserId, 93005, userId, 93003, 93004,
    ]);
  });
});

describe('admin user updates', () => {
  it('updates, clears and preserves phone numbers while enforcing admin access and the phone setting', async () => {
    const request = (body, token = sessionToken) => fetch(`${baseUrl}/api/admin/users/${otherUserId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const body = { full_name: 'Other User', is_admin: false };
    const previousPhoneEnabled = process.env.KVITT_PHONE_ENABLED;
    try {
      process.env.KVITT_PHONE_ENABLED = 'true';
      const nonAdmin = signToken(db.prepare('SELECT * FROM users WHERE id = ?').get(otherUserId));
      expect((await request({ ...body, phone: '0701234567' }, nonAdmin)).status).toBe(403);
      const updated = await request({ ...body, phone: ' 070-123 45 67 ' });
      expect(updated.status).toBe(200);
      expect(await updated.json()).toMatchObject({ phone: '070-123 45 67', is_placeholder: false });
      const users = await (await fetch(`${baseUrl}/api/admin/users`, { headers: { Authorization: `Bearer ${sessionToken}` } })).json();
      expect(users.find((user) => user.id === otherUserId).phone).toBe('070-123 45 67');
      expect((await request({ ...body, phone: 'not a number' })).status).toBe(400);
      expect((await request({ ...body, phone: '1'.repeat(31) })).status).toBe(400);
      expect((await request(body)).status).toBe(200);
      expect(db.prepare('SELECT phone FROM users WHERE id = ?').get(otherUserId).phone).toBe('070-123 45 67');
      process.env.KVITT_PHONE_ENABLED = 'false';
      expect((await request({ ...body, phone: '' })).status).toBe(200);
      expect(db.prepare('SELECT phone FROM users WHERE id = ?').get(otherUserId).phone).toBe('070-123 45 67');
      process.env.KVITT_PHONE_ENABLED = 'true';
      expect((await request({ ...body, phone: '' })).status).toBe(200);
      expect(db.prepare('SELECT phone FROM users WHERE id = ?').get(otherUserId).phone).toBeNull();
      const logs = db.prepare("SELECT metadata_json FROM activity_logs WHERE event_type = 'admin.user.updated'").all();
      expect(logs.some((entry) => JSON.parse(entry.metadata_json).phone_changed)).toBe(true);
      expect(logs.every((entry) => !entry.metadata_json.includes('070-123 45 67'))).toBe(true);
    } finally {
      if (previousPhoneEnabled === undefined) delete process.env.KVITT_PHONE_ENABLED;
      else process.env.KVITT_PHONE_ENABLED = previousPhoneEnabled;
    }
  });
});

describe('admin user deletion', () => {
  it('deletes the requested user without groups and their authentication records', async () => {
    const targetId = 93003;
    db.prepare("INSERT INTO users (id, full_name, user_handle) VALUES (?, 'Delete User', 'delete-user')").run(targetId);
    db.prepare(`
      INSERT INTO passkeys (user_id, credential_id, public_key, device_type)
      VALUES (?, 'delete-user-key', 'test-public-key', 'singleDevice')
    `).run(targetId);
    db.prepare(`
      INSERT INTO user_recovery_tokens (user_id, token, expires_at)
      VALUES (?, 'delete-user-recovery', '2027-01-01')
    `).run(targetId);

    const response = await fetch(`${baseUrl}/api/admin/users/${targetId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${sessionToken}` },
    });

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(db.prepare('SELECT id FROM users WHERE id = ?').get(targetId)).toBeUndefined();
    expect(db.prepare('SELECT id FROM passkeys WHERE user_id = ?').all(targetId)).toEqual([]);
    expect(db.prepare('SELECT id FROM user_recovery_tokens WHERE user_id = ?').all(targetId)).toEqual([]);
    expect(db.prepare('SELECT id FROM users ORDER BY id').all()).toEqual([{ id: userId }, { id: otherUserId }]);
  });

  it.each([
    [otherUserId, 400, 'Kan inte radera en användare som är med i grupper.'],
    [999999, 404, 'Användaren hittades inte.'],
  ])('rejects deleting user %i with status %i', async (targetId, status, error) => {
    const response = await fetch(`${baseUrl}/api/admin/users/${targetId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${sessionToken}` },
    });

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error });
    expect(db.prepare('SELECT id FROM users ORDER BY id').all()).toEqual([{ id: userId }, { id: otherUserId }]);
  });
});

describe('group theme ownership', () => {
  it.each(['slate-blue', null])('rejects a member theme update (%s) without changing other fields', async (themeColor) => {
    const memberToken = signToken(db.prepare('SELECT * FROM users WHERE id = ?').get(otherUserId));
    const before = db.prepare('SELECT theme_color, mileage_rate FROM groups WHERE id = ?').get(groupAId);
    const response = await fetch(`${baseUrl}/api/groups/${groupAId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${memberToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme_color: themeColor, mileage_rate: 99 }),
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: groupMembershipMessages.onlyOwnerCanChangeTheme });
    expect(db.prepare('SELECT theme_color, mileage_rate FROM groups WHERE id = ?').get(groupAId)).toEqual(before);
  });

  it('allows the owner to change and clear the group theme', async () => {
    for (const themeColor of ['slate-blue', null]) {
      const response = await fetch(`${baseUrl}/api/groups/${groupAId}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme_color: themeColor }),
      });
      expect(response.status).toBe(200);
      expect((await response.json()).theme_color).toBe(themeColor);
    }
  });
});

describe('archiving trip-linked groups', () => {
  it('marks linked and ordinary groups in the group list', async () => {
    db.prepare("INSERT INTO trips (name, status, group_id, created_by) VALUES ('Resa', 'confirmed', ?, ?)").run(groupAId, userId);
    const groups = await listGroups();
    expect(groups.find((group) => group.id === groupAId).has_linked_trip).toBe(true);
    expect(groups.find((group) => group.id === groupBId).has_linked_trip).toBe(false);
  });

  it('blocks owner and admin archive requests while leaving ordinary groups archivable', async () => {
    db.prepare("INSERT INTO trips (name, status, group_id, created_by) VALUES ('Resa', 'confirmed', ?, ?)").run(groupAId, userId);
    const call = (path, method = 'GET', body) => fetch(`${baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

    expect(await (await call(`/api/groups/${groupAId}`)).json()).toEqual(expect.objectContaining({ has_linked_trip: true }));
    expect(await (await call(`/api/groups/${groupBId}`)).json()).toEqual(expect.objectContaining({ has_linked_trip: false }));
    const adminGroups = await (await call('/api/admin/groups')).json();
    expect(adminGroups.find((group) => group.id === groupAId).has_linked_trip).toBe(true);
    expect(adminGroups.find((group) => group.id === groupBId).has_linked_trip).toBe(false);
    const updated = await (await call(`/api/admin/groups/${groupAId}`, 'PUT', { name: 'Grupp A' })).json();
    expect(updated.has_linked_trip).toBe(true);

    for (const path of [`/api/groups/${groupAId}/archive`, `/api/admin/groups/${groupAId}/archive`]) {
      const response = await call(path, 'POST');
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: groupMembershipMessages.tripGroupCannotBeArchived });
    }
    expect(db.prepare('SELECT archived_at FROM groups WHERE id = ?').get(groupAId).archived_at).toBeNull();
    expect(db.prepare("SELECT COUNT(*) AS count FROM activity_logs WHERE group_id = ? AND event_type = 'group.archived'").get(groupAId).count).toBe(0);

    expect((await call(`/api/groups/${groupBId}/archive`, 'POST')).status).toBe(200);
    expect((await call(`/api/admin/groups/${groupBId}/unarchive`, 'POST')).status).toBe(200);
    expect((await call(`/api/admin/groups/${groupBId}/archive`, 'POST')).status).toBe(200);
  });

  it('allows previously archived trip-linked groups to be reactivated', async () => {
    db.prepare("INSERT INTO trips (name, status, group_id, created_by) VALUES ('Resa', 'confirmed', ?, ?)").run(groupAId, userId);
    for (const path of [`/api/groups/${groupAId}/unarchive`, `/api/admin/groups/${groupAId}/unarchive`]) {
      db.prepare("UPDATE groups SET archived_at = '2026-01-01' WHERE id = ?").run(groupAId);
      const response = await fetch(`${baseUrl}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${sessionToken}` } });
      expect(response.status).toBe(200);
      expect((await response.json()).archived_at).toBeNull();
    }
  });
});

describe('reusable group membership middleware', () => {
  it('resolves activity by numeric ID even if another group has the same numeric slug', async () => {
    db.prepare('UPDATE groups SET slug = ? WHERE id = ?').run(String(groupAId), groupBId);
    const response = await fetch(`${baseUrl}/api/groups/by-id/${groupAId}/activity`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(expect.objectContaining({ name: 'Grupp A', slug: 'grupp-a' }));
    expect((await fetch(`${baseUrl}/api/groups/by-id/999999/activity`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    })).status).toBe(404);
  });

  it('accepts member IDs and slugs and rejects unauthenticated, nonmember and unknown groups', async () => {
    const get = (key, bearer = sessionToken) => fetch(`${baseUrl}/test/${key}`, {
      headers: bearer ? { Authorization: `Bearer ${bearer}` } : {},
    });
    for (const key of [String(groupAId), 'grupp-a']) {
      const response = await get(key);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ groupId: groupAId });
    }
    expect((await get('grupp-a', null)).status).toBe(401);
    db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(groupAId, otherUserId);
    const outsider = signToken(db.prepare('SELECT * FROM users WHERE id = ?').get(otherUserId));
    expect((await get('grupp-a', outsider)).status).toBe(403);
    expect((await get('unknown')).status).toBe(404);
  });
});

describe('POST /api/groups', () => {
  it('adds uniquely matching users and creates claimable placeholders for other names', async () => {
    const response = await createGroup({
      name: 'New group',
      member_names: ['  OTHER USER  ', 'Guest Person'],
    });

    expect(response.status).toBe(201);
    const memberships = db.prepare(`
      SELECT u.id, u.full_name, u.is_placeholder
      FROM group_members gm
      JOIN users u ON u.id = gm.user_id
      WHERE gm.group_id = ?
      ORDER BY u.id
    `).all(response.body.id);
    expect(memberships).toEqual([
      { id: userId, full_name: 'Route User', is_placeholder: 0 },
      { id: otherUserId, full_name: 'Other User', is_placeholder: 0 },
      expect.objectContaining({ full_name: 'Guest Person', is_placeholder: 1 }),
    ]);
  });

  it('still creates groups when no member names are provided', async () => {
    const response = await createGroup({ name: 'Solo group' });

    expect(response.status).toBe(201);
    expect(db.prepare('SELECT user_id FROM group_members WHERE group_id = ?').all(response.body.id))
      .toEqual([{ user_id: userId }]);
  });

  it('keeps ambiguous names as placeholders instead of linking an arbitrary account', async () => {
    db.prepare(`
      INSERT INTO users (id, full_name, user_handle, is_placeholder)
      VALUES (93003, 'Other User', 'another-other-user', 0)
    `).run();

    const response = await createGroup({ name: 'Ambiguous group', member_names: ['Other User'] });

    expect(response.status).toBe(201);
    const members = db.prepare(`
      SELECT u.id, u.full_name, u.is_placeholder
      FROM group_members gm
      JOIN users u ON u.id = gm.user_id
      WHERE gm.group_id = ?
      ORDER BY u.id
    `).all(response.body.id);
    expect(members).toHaveLength(2);
    expect(members[0]).toMatchObject({ id: userId, is_placeholder: 0 });
    expect(members[1]).toMatchObject({ full_name: 'Other User', is_placeholder: 1 });
  });
});

describe('GET /api/groups default group', () => {
  it('marks the group with the latest expense written by the user as default', async () => {
    insertExpense(groupAId, '2026-02-01 10:00:00');
    insertActivity(groupAId, userId, '2026-02-01 10:00:00');
    insertExpense(groupBId, '2026-02-02 10:00:00');
    insertActivity(groupBId, userId, '2026-02-02 10:00:00');

    const groups = await listGroups();

    expect(groups.find((group) => group.id === groupAId).is_default).toBe(false);
    expect(groups.find((group) => group.id === groupBId)).toMatchObject({
      is_default: true,
      last_used_by_me_at: '2026-02-02 10:00:00',
    });
  });

  it("ignores another member's later expense activity", async () => {
    insertExpense(groupBId, '2026-02-02 10:00:00');
    insertActivity(groupBId, userId, '2026-02-02 10:00:00');
    insertExpense(groupAId, '2026-02-03 10:00:00', otherUserId);
    insertActivity(groupAId, otherUserId, '2026-02-03 10:00:00');

    const groups = await listGroups();

    expect(groups.find((group) => group.id === groupBId).is_default).toBe(true);
    expect(groups.find((group) => group.id === groupAId).last_used_by_me_at).toBeNull();
  });

  it('falls back to the next active group when the latest group is archived', async () => {
    insertActivity(groupAId, userId, '2026-02-01 10:00:00');
    insertActivity(groupBId, userId, '2026-02-02 10:00:00');
    db.prepare("UPDATE groups SET archived_at = '2026-02-03 10:00:00' WHERE id = ?").run(groupBId);

    const groups = await listGroups();

    expect(groups.find((group) => group.id === groupAId).is_default).toBe(true);
    expect(groups.find((group) => group.id === groupBId).is_default).toBe(false);
  });

  it('uses the first active group in the existing sort order without user activity', async () => {
    insertExpense(groupAId, '2026-02-03 10:00:00', otherUserId);
    insertExpense(groupBId, '2026-02-02 10:00:00', otherUserId);

    const groups = await listGroups();

    expect(groups[0].id).toBe(groupAId);
    expect(groups[0].is_default).toBe(true);
    expect(groups.filter((group) => group.is_default)).toHaveLength(1);
  });

  it('uses a newer settlement for last_activity_at', async () => {
    insertExpense(groupAId, '2026-02-01 10:00:00');
    db.prepare(`
      INSERT INTO settlements (group_id, payer_id, receiver_id, amount, settled_at)
      VALUES (?, ?, ?, 100, '2026-02-04 10:00:00')
    `).run(groupAId, userId, otherUserId);

    const groups = await listGroups();

    expect(groups.find((group) => group.id === groupAId).last_activity_at)
      .toBe('2026-02-04 10:00:00');
  });
});
