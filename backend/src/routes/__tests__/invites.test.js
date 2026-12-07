import fs from 'node:fs';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const databasePath = `./data/invite-route-tests-${process.pid}.db`;
process.env.DB_PATH = databasePath;
process.env.JWT_SECRET = 'invite-route-test-secret';

const { db, initializeDatabase } = await import('../../db/database.js');
const { signToken } = await import('../../auth/token.js');
const { default: invitesRouter } = await import('../invites.js');

const memberId = 96001;
const outsiderId = 96002;
const inviteToken = '02d71107-7c87-4984-8ce6-ea1b74d363e8';
let server;
let baseUrl;

function tokenFor(userId) {
  return signToken(db.prepare('SELECT * FROM users WHERE id = ?').get(userId));
}

async function getMembership(userId, token = inviteToken) {
  const response = await fetch(`${baseUrl}/api/invite/${token}/membership`, {
    headers: userId ? { Authorization: ['Bearer', tokenFor(userId)].join(' ') } : {},
  });
  return { status: response.status, body: await response.json() };
}

beforeAll(async () => {
  initializeDatabase();
  const app = express();
  app.use(express.json());
  app.use('/api/invite', invitesRouter);
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(() => {
  db.exec(`
    DELETE FROM group_invites;
    DELETE FROM group_members;
    DELETE FROM groups;
    DELETE FROM users;
  `);
  for (const [id, name, handle] of [[memberId, 'Member User', 'member-user'], [outsiderId, 'Outsider User', 'outsider-user']]) {
    db.prepare('INSERT INTO users (id, full_name, user_handle, is_placeholder) VALUES (?, ?, ?, 0)').run(id, name, handle);
  }
  const groupId = Number(db.prepare(`
    INSERT INTO groups (name, slug, created_by) VALUES ('Oppdal', 'oppdal', ?)
  `).run(memberId).lastInsertRowid);
  db.prepare('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)').run(groupId, memberId);
  db.prepare(`
    INSERT INTO group_invites (group_id, token, created_by, expires_at)
    VALUES (?, ?, ?, datetime('now', '+1 day'))
  `).run(groupId, inviteToken, memberId);
});

afterAll(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  db.close();
  for (const suffix of ['', '-shm', '-wal']) {
    fs.rmSync(`${databasePath}${suffix}`, { force: true });
  }
});

describe('GET /api/invite/:token/membership', () => {
  it('returns the group slug for an existing member', async () => {
    const response = await getMembership(memberId);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ is_member: true, slug: 'oppdal' });
  });

  it('reports non-members without revealing the slug', async () => {
    const response = await getMembership(outsiderId);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ is_member: false, slug: null });
  });

  it('requires authentication', async () => {
    const response = await getMembership(null);

    expect(response.status).toBe(401);
  });

  it('rejects unknown invite tokens', async () => {
    const response = await getMembership(memberId, '00000000-0000-0000-0000-000000000000');

    expect(response.status).toBe(410);
  });
});
