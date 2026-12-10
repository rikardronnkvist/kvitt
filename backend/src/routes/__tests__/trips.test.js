import fs from 'node:fs';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const databasePath = `./data/trip-route-tests-${process.pid}.db`;
process.env.DB_PATH = databasePath;
process.env.JWT_SECRET = 'trip-route-test-secret';
process.env.TRIPP_ENABLED = 'true';
process.env.TRIPP_PUBLIC_ORIGIN = 'https://tripp.example';
process.env.FRONTEND_PUBLIC_ORIGIN = 'https://kvitt.example';

const { db, initializeDatabase } = await import('../../db/database.js');
const { signToken, createApiToken } = await import('../../auth/token.js');
const { mountTrippRoutes } = await import('../tripp.js');
const { default: authRoutes } = await import('../auth.js');
const { isValidInviteToken } = await import('../../utils/settings.js');

const adminId = 96001;
const memberId = 96002;
const outsiderId = 96003;
let server;
let baseUrl;

function insertUser(id, fullName) {
  db.prepare('INSERT INTO users (id, full_name, user_handle, is_placeholder) VALUES (?, ?, ?, 0)')
    .run(id, fullName, `trip-test-${id}`);
}

function tokenFor(userId) {
  return signToken(db.prepare('SELECT * FROM users WHERE id = ?').get(userId));
}

async function request(method, path, userId, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  const bearer = token ?? (userId ? tokenFor(userId) : null);
  if (bearer) headers.Authorization = ['Bearer', bearer].join(' ');
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

async function createProposal(body = {}) {
  const response = await request('POST', '/api/trips', adminId, {
    name: 'Nissedal vår',
    area: 'Hægefjell',
    date_options: [
      { start_date: '2027-05-06', end_date: '2027-05-09', note: 'Kristi himmelsfärd' },
      { start_date: '2027-05-12', end_date: '2027-05-16' },
    ],
    ...body,
  });
  expect(response.status).toBe(201);
  return response.body;
}

async function inviteMember(tripId) {
  const invite = await request('POST', `/api/trips/${tripId}/invite`, adminId);
  expect(invite.status).toBe(201);
  const accepted = await request('POST', `/api/trip-invites/${invite.body.token}/accept`, memberId);
  expect(accepted.status).toBe(200);
  return invite.body;
}

beforeAll(async () => {
  initializeDatabase();
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  expect(mountTrippRoutes(app)).toBe(true);
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(() => {
  db.exec(`
    DELETE FROM trips;
    DELETE FROM group_members;
    DELETE FROM activity_logs;
    DELETE FROM groups;
    DELETE FROM api_tokens;
    DELETE FROM users;
  `);
  insertUser(adminId, 'Anna Admin');
  insertUser(memberId, 'Erik Medlem');
  insertUser(outsiderId, 'Olle Utanför');
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(`${databasePath}${suffix}`, { force: true });
  }
});

describe('trip proposals', () => {
  it('creates a proposal with the creator as admin and date options', async () => {
    const trip = await createProposal();
    expect(trip.status).toBe('proposal');
    expect(trip.my_role).toBe('admin');
    expect(trip.group).toBeNull();
    expect(trip.participants).toEqual([expect.objectContaining({ id: adminId, role: 'admin', interest: 'yes' })]);
    expect(trip.date_options.map((option) => option.start_date)).toEqual(['2027-05-06', '2027-05-12']);
  });

  it('rejects invalid dates and reversed ranges', async () => {
    const invalid = await request('POST', '/api/trips', adminId, {
      name: 'Fel', date_options: [{ start_date: '2027-02-30', end_date: '2027-03-02' }],
    });
    expect(invalid.status).toBe(400);
    const reversed = await request('POST', '/api/trips', adminId, {
      name: 'Fel', date_options: [{ start_date: '2027-05-10', end_date: '2027-05-01' }],
    });
    expect(reversed.status).toBe(400);
  });

  it('hides trips from non-participants with 404', async () => {
    const trip = await createProposal();
    expect((await request('GET', `/api/trips/${trip.id}`, outsiderId)).status).toBe(404);
    expect((await request('PUT', `/api/trips/${trip.id}/interest`, outsiderId, { interest: 'yes' })).status).toBe(404);
    expect((await request('GET', '/api/trips', outsiderId)).body).toEqual([]);
  });

  it('lets invitees join, register interest and vote on dates', async () => {
    const trip = await createProposal();
    await inviteMember(trip.id);

    const interest = await request('PUT', `/api/trips/${trip.id}/interest`, memberId, { interest: 'maybe' });
    expect(interest.status).toBe(200);
    expect(interest.body.my_interest).toBe('maybe');

    const optionId = trip.date_options[0].id;
    await request('PUT', `/api/trips/${trip.id}/date-options/${optionId}/vote`, adminId, { answer: 'yes' });
    const vote = await request('PUT', `/api/trips/${trip.id}/date-options/${optionId}/vote`, memberId, { answer: 'maybe' });
    expect(vote.status).toBe(200);
    const option = vote.body.date_options.find((entry) => entry.id === optionId);
    expect(option.counts).toEqual({ yes: 1, maybe: 1, no: 0 });
    expect(option.score).toBe(3);
    expect(option.my_answer).toBe('maybe');

    const cleared = await request('PUT', `/api/trips/${trip.id}/date-options/${optionId}/vote`, memberId, { answer: null });
    expect(cleared.body.date_options.find((entry) => entry.id === optionId).counts.maybe).toBe(0);
  });

  it('reuses the active invite and shows it only to admins', async () => {
    const trip = await createProposal();
    const invite = await inviteMember(trip.id);
    expect(invite.url).toBe(`https://tripp.example/join/${invite.token}`);
    const again = await request('POST', `/api/trips/${trip.id}/invite`, adminId);
    expect(again.body.token).toBe(invite.token);
    expect((await request('GET', `/api/trips/${trip.id}`, adminId)).body.invite.token).toBe(invite.token);
    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).body.invite).toBeNull();
    expect((await request('POST', `/api/trips/${trip.id}/invite`, memberId)).status).toBe(403);
  });

  it('shows public invite info and accepts trip invites as registration tokens', async () => {
    const trip = await createProposal();
    const invite = await request('POST', `/api/trips/${trip.id}/invite`, adminId);
    const info = await request('GET', `/api/trip-invites/${invite.body.token}`);
    expect(info.status).toBe(200);
    expect(info.body.trip).toEqual(expect.objectContaining({ name: 'Nissedal vår', created_by_name: 'Anna Admin', participant_count: 1 }));
    expect(isValidInviteToken(invite.body.token)).toBe(true);
    expect((await request('GET', '/api/trip-invites/not-a-real-token-123456')).status).toBe(410);
  });

  it('only lets admins change the proposal and date options', async () => {
    const trip = await createProposal();
    await inviteMember(trip.id);
    expect((await request('PATCH', `/api/trips/${trip.id}`, memberId, { name: 'Ny' })).status).toBe(403);
    expect((await request('POST', `/api/trips/${trip.id}/date-options`, memberId, { start_date: '2027-06-01', end_date: '2027-06-03' })).status).toBe(403);

    const updated = await request('PATCH', `/api/trips/${trip.id}`, adminId, { name: 'Nissedal maj', area: null });
    expect(updated.body).toEqual(expect.objectContaining({ name: 'Nissedal maj', area: null }));
    const added = await request('POST', `/api/trips/${trip.id}/date-options`, adminId, { start_date: '2027-06-01', end_date: '2027-06-03' });
    expect(added.status).toBe(201);
    expect(added.body.date_options).toHaveLength(3);
  });

  it('keeps at least one admin and lets members leave', async () => {
    const trip = await createProposal();
    await inviteMember(trip.id);
    expect((await request('DELETE', `/api/trips/${trip.id}/participants/${adminId}`, adminId)).status).toBe(409);
    expect((await request('PATCH', `/api/trips/${trip.id}/participants/${adminId}`, adminId, { role: 'member' })).status).toBe(409);
    expect((await request('DELETE', `/api/trips/${trip.id}/participants/${adminId}`, memberId)).status).toBe(403);
    expect((await request('DELETE', `/api/trips/${trip.id}/participants/${memberId}`, memberId)).status).toBe(204);
    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).status).toBe(404);
  });
});

describe('confirming a trip', () => {
  it('creates one Kvitt group with the selected participants', async () => {
    const trip = await createProposal();
    await inviteMember(trip.id);
    db.prepare("INSERT INTO trip_participants (trip_id, user_id, role) VALUES (?, ?, 'member')").run(trip.id, outsiderId);

    const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[1].id,
      participant_ids: [adminId, memberId],
    });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body).toEqual(expect.objectContaining({
      status: 'confirmed', start_date: '2027-05-12', end_date: '2027-05-16',
    }));
    expect(confirmed.body.group.url).toBe(`https://kvitt.example/groups/${confirmed.body.group.slug}`);
    expect(confirmed.body.participants.map((participant) => participant.id).sort()).toEqual([adminId, memberId]);

    const members = db.prepare('SELECT user_id FROM group_members WHERE group_id = ? ORDER BY user_id')
      .all(confirmed.body.group.id).map((row) => Number(row.user_id));
    expect(members).toEqual([adminId, memberId]);
    expect(db.prepare('SELECT COUNT(*) AS count FROM groups').get().count).toBe(1);
    expect(db.prepare('SELECT COUNT(*) AS count FROM trip_invites WHERE trip_id = ?').get(trip.id).count).toBe(0);

    const again = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      start_date: '2027-05-12', end_date: '2027-05-16', participant_ids: [adminId],
    });
    expect(again.status).toBe(409);
    expect((await request('DELETE', `/api/trips/${trip.id}`, adminId)).status).toBe(409);
    expect((await request('PUT', `/api/trips/${trip.id}/interest`, memberId, { interest: 'no' })).status).toBe(409);
  });

  it('accepts custom dates and validates the participant list', async () => {
    const trip = await createProposal({ date_options: [] });
    await inviteMember(trip.id);
    expect((await request('POST', `/api/trips/${trip.id}/confirm`, memberId, {
      start_date: '2027-07-01', end_date: '2027-07-04', participant_ids: [memberId],
    })).status).toBe(403);
    expect((await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      participant_ids: [adminId],
    })).status).toBe(400);
    expect((await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      start_date: '2027-07-01', end_date: '2027-07-04', participant_ids: [memberId],
    })).status).toBe(400);
    expect((await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      start_date: '2027-07-01', end_date: '2027-07-04', participant_ids: [adminId, outsiderId],
    })).status).toBe(400);

    const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      start_date: '2027-07-01', end_date: '2027-07-04', participant_ids: [adminId, memberId], group_name: 'Klätterresa juli',
    });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.group.name).toBe('Klätterresa juli');
  });

  it('deletes proposals without touching groups', async () => {
    const trip = await createProposal();
    expect((await request('DELETE', `/api/trips/${trip.id}`, adminId)).status).toBe(204);
    expect((await request('GET', `/api/trips/${trip.id}`, adminId)).status).toBe(404);
  });
});

describe('api token scopes', () => {
  function insertApiToken(scopes) {
    const token = createApiToken();
    db.prepare('INSERT INTO api_tokens (id, user_id, name, secret_hash, scopes) VALUES (?, ?, ?, ?, ?)')
      .run(token.id, adminId, 'test', token.secretHash, JSON.stringify(scopes));
    return token.token;
  }

  it('lets personal access tokens opt into trip scopes', async () => {
    const plain = await request('POST', '/api/auth/api-tokens', adminId, { name: 'Utan resor' });
    expect(plain.status).toBe(201);
    expect(plain.body.api_token.scopes).not.toContain('trips:read');

    const created = await request('POST', '/api/auth/api-tokens', adminId, { name: 'Resor', can_write_trips: true });
    expect(created.status).toBe(201);
    expect(created.body.api_token.scopes).toEqual(expect.arrayContaining(['trips:read', 'trips:write']));
    const secret = created.body.token;
    const trip = await createProposal();
    expect((await request('GET', `/api/trips/${trip.id}`, null, undefined, secret)).status).toBe(200);
    expect((await request('PUT', `/api/trips/${trip.id}/interest`, null, { interest: 'maybe' }, secret)).status).toBe(200);
  });

  it('requires trips:read to read and trips:write to change', async () => {
    const trip = await createProposal();
    const readOnly = insertApiToken(['trips:read']);
    expect((await request('GET', `/api/trips/${trip.id}`, null, undefined, readOnly)).status).toBe(200);
    expect((await request('PUT', `/api/trips/${trip.id}/interest`, null, { interest: 'no' }, readOnly)).status).toBe(403);
    const none = insertApiToken(['groups:read']);
    expect((await request('GET', '/api/trips', null, undefined, none)).status).toBe(403);
  });
});

describe('feature flag', () => {
  it('does not mount Tripp routes when disabled', () => {
    process.env.TRIPP_ENABLED = 'false';
    try {
      const app = express();
      expect(mountTrippRoutes(app)).toBe(false);
    } finally {
      process.env.TRIPP_ENABLED = 'true';
    }
  });
});
