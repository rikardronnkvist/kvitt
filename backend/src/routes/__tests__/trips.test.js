import fs from 'node:fs';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import express from 'express';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getThemeForGroup, GROUP_THEMES } from '../../../../frontend/src/lib/groupTheme.js';
import { getTripTheme } from '../../../../tripp/src/lib/tripTheme.js';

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
const { default: groupsRouter } = await import('../groups.js');
const { default: invitesRouter } = await import('../invites.js');
const { default: adminRouter } = await import('../admin.js');
const { ensureRegistrationAccessToken, isValidInviteToken } = await import('../../utils/settings.js');

const adminId = 96001;
const memberId = 96002;
const outsiderId = 96003;
let server;
let baseUrl;
let testIp;
let nextTestIp = 1;

function insertUser(id, fullName) {
  db.prepare('INSERT INTO users (id, full_name, user_handle, is_placeholder) VALUES (?, ?, ?, 0)')
    .run(id, fullName, `trip-test-${id}`);
}

function tokenFor(userId) {
  return signToken(db.prepare('SELECT * FROM users WHERE id = ?').get(userId));
}

async function request(method, path, userId, body, token) {
  const headers = { 'Content-Type': 'application/json', 'X-Forwarded-For': testIp };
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
  app.set('trust proxy', 'loopback');
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  app.use('/api/groups', groupsRouter);
  app.use('/api/invite', invitesRouter);
  app.use('/api/admin', adminRouter);
  expect(mountTrippRoutes(app)).toBe(true);
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(() => {
  testIp = `192.0.2.${nextTestIp++}`;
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
  it('creates unique, name-based slugs without colliding with the new-trip route', async () => {
    const first = await createProposal();
    const second = await createProposal();
    const reserved = await createProposal({ name: 'New' });
    const numeric = await createProposal({ name: '123' });
    expect([first.slug, second.slug, reserved.slug, numeric.slug]).toEqual(['nissedal-var', 'nissedal-var-1', 'new-1', '123-1']);
    expect((await request('GET', `/api/trips/by-slug/${numeric.slug}`, adminId)).body.id).toBe(numeric.id);
    expect((await request('GET', `/api/trips/by-slug/${first.slug}`, outsiderId)).status).toBe(404);
    expect((await request('GET', '/api/trips', adminId)).body.find((entry) => entry.id === first.id).slug).toBe(first.slug);
    const renamed = await request('PATCH', `/api/trips/${first.id}`, adminId, { name: 'New' });
    expect(renamed.body.slug).toBe('new-2');
    expect((await request('GET', '/api/trips/by-slug/nissedal-var', adminId)).status).toBe(404);
    expect((await request('GET', `/api/trips/${first.id}`, adminId)).body.slug).toBe('new-2');
  });

  it('backfills legacy slugs and aligns linked names with the group without changing them on restart', async () => {
    const proposal = await createProposal();
    const confirmed = await request('POST', `/api/trips/${proposal.id}/confirm`, adminId, {
      option_id: proposal.date_options[0].id, participant_ids: [adminId],
    });
    const groupId = confirmed.body.group.id;
    db.prepare("UPDATE groups SET name = 'Äldre grupp', slug = 'aldre-grupp' WHERE id = ?").run(groupId);
    db.prepare("UPDATE trips SET name = 'Gammalt resnamn' WHERE id = ?").run(proposal.id);
    const other = await createProposal({ name: 'Äldre grupp' });
    db.exec('DROP INDEX idx_trips_slug; ALTER TABLE trips DROP COLUMN slug;');
    initializeDatabase();
    expect(db.prepare('SELECT name, slug FROM trips WHERE id = ?').get(proposal.id)).toEqual({ name: 'Äldre grupp', slug: 'aldre-grupp' });
    expect(db.prepare('SELECT slug FROM trips WHERE id = ?').get(other.id).slug).toBe('aldre-grupp-1');
    initializeDatabase();
    expect(db.prepare('SELECT slug FROM trips WHERE id = ?').get(other.id).slug).toBe('aldre-grupp-1');
  });

  it('migrates existing trips without losing their data', async () => {
    const trip = await createProposal();
    db.exec('ALTER TABLE trips DROP COLUMN theme_color');
    db.exec('ALTER TABLE trips DROP COLUMN archived_at');
    db.exec('ALTER TABLE trips DROP COLUMN notes');
    initializeDatabase();
    expect(db.prepare('SELECT name, theme_color, archived_at, notes FROM trips WHERE id = ?').get(trip.id))
      .toEqual({ name: 'Nissedal vår', theme_color: null, archived_at: null, notes: null });
    initializeDatabase();
  });

  it('creates a proposal with the creator as admin and date options', async () => {
    const trip = await createProposal();
    expect(trip.status).toBe('proposal');
    expect(trip.my_role).toBe('admin');
    expect(trip.group).toBeNull();
    expect(trip.participants).toEqual([expect.objectContaining({ id: adminId, role: 'admin', interest: 'yes' })]);
    expect(trip.date_options.map((option) => option.start_date)).toEqual(['2027-05-06', '2027-05-12']);
  });

  it('rejects invalid dates and reversed ranges', async () => {
    expect((await request('POST', '/api/trips', adminId, { name: 'Fel' })).status).toBe(400);
    expect((await request('POST', '/api/trips', adminId, { name: 'Fel', date_options: [] })).status).toBe(400);
    const invalid = await request('POST', '/api/trips', adminId, {
      name: 'Fel', date_options: [{ start_date: '2027-02-30', end_date: '2027-03-02' }],
    });
    expect(invalid.status).toBe(400);
    const reversed = await request('POST', '/api/trips', adminId, {
      name: 'Fel', date_options: [{ start_date: '2027-05-10', end_date: '2027-05-01' }],
    });
    expect(reversed.status).toBe(400);
  });

  it('edits and clears proposal descriptions while preserving validation and permissions', async () => {
    const trip = await createProposal({ description: 'Original' });
    expect(trip.can_edit_description).toBe(true);
    await inviteMember(trip.id);
    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).body.can_edit_description).toBe(false);
    expect((await request('PATCH', `/api/trips/${trip.id}`, memberId, { description: 'Nekad' })).status).toBe(403);
    expect((await request('PATCH', `/api/trips/${trip.id}`, outsiderId, { description: 'Nekad' })).status).toBe(404);
    expect((await request('PATCH', `/api/trips/${trip.id}`, adminId, { description: 'x'.repeat(1001) })).status).toBe(400);
    const updated = await request('PATCH', `/api/trips/${trip.id}`, adminId, { description: '  Rad 1\nRad 2  ' });
    expect(updated.status).toBe(200);
    expect(updated.body).toEqual(expect.objectContaining({ name: trip.name, slug: trip.slug, description: '  Rad 1\nRad 2  ' }));
    expect((await request('GET', `/api/trips/${trip.id}`, adminId)).body.description).toBe('  Rad 1\nRad 2  ');
    expect((await request('PATCH', `/api/trips/${trip.id}`, adminId, { description: '' })).body.description).toBeNull();
    await request('POST', `/api/trips/${trip.id}/archive`, adminId);
    expect((await request('GET', `/api/trips/${trip.id}`, adminId)).body.can_edit_description).toBe(false);
    expect((await request('PATCH', `/api/trips/${trip.id}`, adminId, { description: 'Nekad' })).status).toBe(409);
  });

  it('only lets the relevant trip owner edit descriptions, even when roles change', async () => {
    const trip = await createProposal({ description: '**Ursprung**' });
    await inviteMember(trip.id);
    await request('PATCH', `/api/trips/${trip.id}/participants/${memberId}`, adminId, { role: 'admin' });
    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).body.can_edit_description).toBe(false);
    expect((await request('PATCH', `/api/trips/${trip.id}`, memberId, { description: 'Nekad' })).status).toBe(403);
    expect((await request('PATCH', `/api/trips/${trip.id}/participants/${adminId}`, memberId, { role: 'member' })).status).toBe(200);
    expect((await request('GET', `/api/trips/${trip.id}`, adminId)).body.can_edit_description).toBe(true);
    expect((await request('PATCH', `/api/trips/${trip.id}`, adminId, { description: '    kod\nrad  ' })).body.description).toBe('    kod\nrad  ');
    expect((await request('PATCH', `/api/trips/${trip.id}`, adminId, { name: 'Nekat' })).status).toBe(403);

    const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, memberId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId, memberId],
    });
    expect(confirmed.status).toBe(200);
    expect((await request('GET', `/api/trips/${trip.id}`, adminId)).body.can_edit_description).toBe(false);
    expect((await request('PATCH', `/api/trips/${trip.id}`, adminId, { description: 'Nekad' })).status).toBe(403);
    expect((await request('PATCH', `/api/trips/${trip.id}`, memberId, { description: '# Ny beskrivning' })).body.description).toBe('# Ny beskrivning');
    await request('PATCH', `/api/trips/${trip.id}/participants/${adminId}`, memberId, { role: 'admin' });
    await request('PATCH', `/api/trips/${trip.id}/participants/${memberId}`, adminId, { role: 'member' });
    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).body.can_edit_description).toBe(true);
    expect((await request('PATCH', `/api/trips/${trip.id}`, memberId, { description: 'Ägaren' })).body.description).toBe('Ägaren');
  });

  it('lets participants edit shared Markdown notes without overwriting concurrent changes', async () => {
    const trip = await createProposal();
    await inviteMember(trip.id);
    expect(trip.notes).toBeNull();
    expect(trip.can_edit_notes).toBe(true);
    const path = `/api/trips/${trip.id}/notes`;
    const notes = '    kod\n\n**Viktigt**  \nNästa rad';
    const updated = await request('PUT', path, memberId, { notes, previous_notes: null });
    expect(updated.status).toBe(200);
    expect(updated.body.notes).toBe(notes);
    expect((await request('GET', `/api/trips/${trip.id}`, adminId)).body.notes).toBe(notes);
    expect((await request('PUT', path, outsiderId, { notes: 'Nekad', previous_notes: notes })).status).toBe(404);
    expect((await request('PUT', path, adminId, { notes: 'Nekad', previous_notes: null })).status).toBe(409);
    expect((await request('PUT', path, adminId, { notes: 12, previous_notes: notes })).status).toBe(400);
    expect((await request('PUT', path, adminId, { notes: 'x'.repeat(10001), previous_notes: notes })).status).toBe(400);
    expect((await request('PUT', path, adminId, { notes: 'saknar tidigare version' })).status).toBe(400);
    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).body.notes).toBe(notes);

    const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId, memberId],
    });
    expect(confirmed.body.notes).toBe(notes);
    expect((await request('PUT', path, memberId, { notes: '', previous_notes: notes })).body.notes).toBeNull();
    db.prepare("UPDATE groups SET archived_at = '2026-01-01' WHERE id = ?").run(confirmed.body.group.id);
    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).body.can_edit_notes).toBe(false);
    expect((await request('PUT', path, memberId, { notes: 'Nekad', previous_notes: null })).status).toBe(409);
    db.prepare('UPDATE groups SET archived_at = NULL WHERE id = ?').run(confirmed.body.group.id);
    await request('POST', `/api/trips/${trip.id}/archive`, adminId);
    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).body.can_edit_notes).toBe(false);
    expect((await request('PUT', path, memberId, { notes: 'Nekad', previous_notes: null })).status).toBe(409);
  });

  it('omits the removed response deadline with both new and legacy database schemas', async () => {
    const fresh = await createProposal({ response_deadline: 'not-a-date' });
    expect(fresh).not.toHaveProperty('response_deadline');
    expect(db.prepare('PRAGMA table_info(trips)').all().map((column) => column.name)).not.toContain('response_deadline');
    db.exec('ALTER TABLE trips ADD COLUMN response_deadline TEXT');
    try {
      const trip = await createProposal({ response_deadline: '2030-01-01' });
      expect(trip).not.toHaveProperty('response_deadline');
      expect(db.prepare('SELECT response_deadline FROM trips WHERE id = ?').get(trip.id).response_deadline).toBeNull();
      db.prepare('UPDATE trips SET response_deadline = ? WHERE id = ?').run('2030-01-01', trip.id);
      const updated = await request('PATCH', `/api/trips/${trip.id}`, adminId, { name: 'Nytt namn', response_deadline: '2031-01-01' });
      expect(updated.status).toBe(200);
      expect(updated.body).not.toHaveProperty('response_deadline');
      expect(db.prepare('SELECT response_deadline FROM trips WHERE id = ?').get(trip.id).response_deadline).toBe('2030-01-01');
      const detail = await request('GET', `/api/trips/${trip.id}`, adminId);
      expect(detail.status).toBe(200);
      expect(detail.body).not.toHaveProperty('response_deadline');
      const listing = await request('GET', '/api/trips', adminId);
      expect(listing.status).toBe(200);
      expect(listing.body.find((entry) => entry.id === trip.id)).not.toHaveProperty('response_deadline');
      const invite = await request('POST', `/api/trips/${trip.id}/invite`, adminId);
      expect(invite.status).toBe(201);
      const preview = await request('GET', `/api/trip-invites/${invite.body.token}`);
      expect(preview.status).toBe(200);
      expect(preview.body.trip).not.toHaveProperty('response_deadline');
    } finally {
      db.exec('ALTER TABLE trips DROP COLUMN response_deadline');
    }
  });

  it('accepts same-day ranges and keeps the maximum date span', async () => {
    const trip = await createProposal({ date_options: [{ start_date: '2027-05-01', end_date: '2027-05-01' }] });
    expect(trip.date_options[0].end_date).toBe('2027-05-01');
    await createProposal({ date_options: [{ start_date: '2027-05-01', end_date: '2027-06-30' }] });
    const tooLong = await request('POST', '/api/trips', adminId, {
      name: 'För långt', date_options: [{ start_date: '2027-05-01', end_date: '2027-07-01' }],
    });
    expect(tooLong.status).toBe(400);
  });

  it('only allows date voting with multiple options and updates unanswered counts as options change', async () => {
    const trip = await createProposal({ date_options: [{ start_date: '2027-05-06', end_date: '2027-05-09' }] });
    const firstId = trip.date_options[0].id;
    await inviteMember(trip.id);

    let listing = (await request('GET', '/api/trips', memberId)).body[0];
    expect(listing).toEqual(expect.objectContaining({
      date_option_count: 1, my_unanswered_count: 0, proposal_start_date: '2027-05-06', proposal_end_date: '2027-05-09',
    }));
    expect((await request('PUT', `/api/trips/${trip.id}/date-options/${firstId}/vote`, memberId, { answer: 'yes' })).status).toBe(409);

    const added = await request('POST', `/api/trips/${trip.id}/date-options`, adminId, { start_date: '2027-06-01', end_date: '2027-06-03' });
    expect(added.status).toBe(201);
    listing = (await request('GET', '/api/trips', memberId)).body[0];
    expect(listing.my_unanswered_count).toBe(2);
    expect((await request('PUT', `/api/trips/${trip.id}/date-options/${firstId}/vote`, memberId, { answer: 'yes' })).status).toBe(200);
    const secondId = added.body.date_options.find((option) => option.id !== firstId).id;
    expect((await request('DELETE', `/api/trips/${trip.id}/date-options/${secondId}`, adminId)).status).toBe(200);
    expect((await request('GET', '/api/trips', memberId)).body[0].my_unanswered_count).toBe(0);
    expect((await request('PUT', `/api/trips/${trip.id}/date-options/${firstId}/vote`, memberId, { answer: 'no' })).status).toBe(409);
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

  it('supports trip place CRUD, member checks and placeholder restrictions', async () => {
    const trip = await createProposal();
    await inviteMember(trip.id);
    const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id,
      participant_ids: [adminId, memberId],
    });
    expect(confirmed.status).toBe(200);

    const resolved = await request('POST', `/api/trips/${trip.id}/places/resolve`, memberId, { input: '59.123456, 18.123456' });
    expect(resolved).toEqual({ status: 200, body: { lat: 59.123456, lng: 18.123456 } });
    expect((await request('POST', `/api/trips/${trip.id}/places/resolve`, outsiderId, { input: '59, 18' })).status).toBe(404);
    expect(await request('POST', `/api/trips/${trip.id}/places/resolve`, memberId, { input: 'invalid' }))
      .toEqual({ status: 422, body: { error: 'Kunde inte läsa ut en plats från länken' } });
    expect(db.prepare('SELECT COUNT(*) AS count FROM trip_places WHERE trip_id = ?').get(trip.id).count).toBe(0);

    const created = await request('POST', `/api/trips/${trip.id}/places`, adminId, {
      name: 'Högklinten',
      lat: 59.123456789,
      lng: 18.123456789,
      url: 'https://example.com/crag',
      notes: 'Parkera vid vägen',
      sort: 1,
    });
    expect(created.status).toBe(201);
    expect(created.body).toEqual(expect.objectContaining({
      name: 'Högklinten',
      lat: 59.12346,
      lng: 18.12346,
      url: 'https://example.com/crag',
      notes: 'Parkera vid vägen',
    }));

    expect(created.body).not.toHaveProperty('kind');
    expect((await request('GET', `/api/trips/${trip.id}/places`, memberId)).body[0]).not.toHaveProperty('kind');
    const updated = await request('PATCH', `/api/trips/${trip.id}/places/${created.body.id}`, adminId, { name: 'Ny plats', kind: 'parking' });
    expect(updated.status).toBe(200);
    expect(updated.body.name).toBe('Ny plats');
    expect(updated.body).not.toHaveProperty('kind');
    expect((await request('GET', `/api/trips/${trip.id}/places`, outsiderId)).status).toBe(404);

    db.prepare('INSERT INTO users (id, full_name, user_handle, is_placeholder) VALUES (?, ?, ?, 1)')
      .run(96004, 'Plats Placeholder', 'trip-placeholder');
    db.prepare('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)')
      .run(confirmed.body.group.id, 96004);
    expect((await request('POST', `/api/trips/${trip.id}/places`, 96004, {
      name: 'Inte tillåtet',
      lat: 60,
      lng: 18,
    })).status).toBe(401);

    expect((await request('POST', `/api/trips/${trip.id}/places`, adminId, {
      name: 'Fel koordinater',
      lat: 91,
      lng: 181,
    })).status).toBe(400);
    expect((await request('POST', `/api/trips/${trip.id}/places`, adminId, {
      name: 'Fel URL',
      lat: 60,
      lng: 18,
      url: 'http://example.com',
    })).status).toBe(400);

    expect((await request('DELETE', `/api/trips/${trip.id}/places/${created.body.id}`, adminId)).status).toBe(204);
    const missing = await request('PATCH', `/api/trips/${trip.id}/places/${created.body.id}`, adminId, { name: 'Borta' });
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('Platsen hittades inte.');
  });

  it('preserves Markdown whitespace when creating and editing place notes', async () => {
    const trip = await createProposal();
    await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId],
    });
    const path = `/api/trips/${trip.id}/places`;
    const notes = '    kod\n\n**Parkering**  \nNästa rad';
    const created = await request('POST', path, adminId, { name: 'Plats', lat: 59, lng: 18, notes });
    expect(created.status).toBe(201);
    expect(created.body.notes).toBe(notes);
    const placePath = `${path}/${created.body.id}`;
    expect((await request('PATCH', placePath, adminId, { name: 'Ny plats' })).body.notes).toBe(notes);
    const edited = '  - lista\n\n    mer kod  ';
    expect((await request('PATCH', placePath, adminId, { notes: edited })).body.notes).toBe(edited);
    expect((await request('GET', path, adminId)).body[0].notes).toBe(edited);
    const maxLength = ` ${'x'.repeat(498)} `;
    expect((await request('PATCH', placePath, adminId, { notes: maxLength })).body.notes).toBe(maxLength);
    expect((await request('PATCH', placePath, adminId, { notes: 'x'.repeat(501) })).status).toBe(400);
    expect((await request('PATCH', placePath, adminId, { notes: '  \n ' })).body.notes).toBeNull();
    expect((await request('PATCH', placePath, adminId, { notes: null })).body.notes).toBeNull();
  });

  it('removes legacy place kinds while preserving places across database initialization', async () => {
    expect(db.prepare('PRAGMA table_info(trip_places)').all().map((column) => column.name)).not.toContain('kind');
    const trip = await createProposal();
    await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId],
    });
    const created = await request('POST', `/api/trips/${trip.id}/places`, adminId, {
      name: 'Plats', lat: 59, lng: 18, notes: 'Anteckning', kind: 'crag',
    });
    expect(created.status).toBe(201);
    expect(created.body).not.toHaveProperty('kind');
    const before = db.prepare('SELECT * FROM trip_places WHERE id = ?').get(created.body.id);
    db.exec("ALTER TABLE trip_places ADD COLUMN kind TEXT NOT NULL DEFAULT 'other' CHECK (kind IN ('crag', 'accommodation', 'parking', 'other'))");
    db.prepare('UPDATE trip_places SET kind = ? WHERE id = ?').run('crag', created.body.id);
    db.exec(`
      CREATE TABLE trip_routes (
        id INTEGER PRIMARY KEY,
        trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        place_id INTEGER NOT NULL REFERENCES trip_places(id) ON DELETE CASCADE
      );
      CREATE TRIGGER trip_routes_require_crag_insert BEFORE INSERT ON trip_routes BEGIN
        SELECT RAISE(ABORT, 'route place must be a crag') WHERE NOT EXISTS (
          SELECT 1 FROM trip_places WHERE id = NEW.place_id AND trip_id = NEW.trip_id AND kind = 'crag'
        );
      END;
      CREATE TRIGGER trip_routes_require_crag_update BEFORE UPDATE OF trip_id, place_id ON trip_routes BEGIN
        SELECT RAISE(ABORT, 'route place must be a crag') WHERE NOT EXISTS (
          SELECT 1 FROM trip_places WHERE id = NEW.place_id AND trip_id = NEW.trip_id AND kind = 'crag'
        );
      END;
      CREATE TRIGGER trip_places_delete_routes_on_kind_change AFTER UPDATE OF kind ON trip_places
      WHEN NEW.kind != 'crag' BEGIN DELETE FROM trip_routes WHERE place_id = NEW.id; END;
    `);
    try {
      db.prepare('INSERT INTO trip_routes (id, trip_id, place_id) VALUES (?, ?, ?)').run(1, trip.id, created.body.id);
      initializeDatabase();
      initializeDatabase();
      expect(db.prepare('PRAGMA table_info(trip_places)').all().map((column) => column.name)).not.toContain('kind');
      expect(db.prepare('SELECT * FROM trip_places WHERE id = ?').get(created.body.id)).toEqual(before);
      expect(db.prepare('SELECT * FROM trip_routes WHERE id = 1').get()).toEqual({ id: 1, trip_id: trip.id, place_id: created.body.id });
      const listed = await request('GET', `/api/trips/${trip.id}/places`, adminId);
      expect(listed.body[0]).toEqual(created.body);
      db.prepare('INSERT INTO trip_routes (id, trip_id, place_id) VALUES (?, ?, ?)').run(2, trip.id, created.body.id);
      const otherTrip = await createProposal({ name: 'Annan resa' });
      expect(() => db.prepare('INSERT INTO trip_routes (trip_id, place_id) VALUES (?, ?)').run(otherTrip.id, created.body.id)).toThrow();
      expect(() => db.prepare('UPDATE trip_routes SET trip_id = ? WHERE id = 1').run(otherTrip.id)).toThrow();
    } finally {
      db.exec('DROP TABLE trip_routes');
    }
  });

  it('persists weather and main destination choices independently of place order', async () => {
    const trip = await createProposal();
    await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId],
    });
    const places = [];
    for (let i = 0; i < 4; i += 1) {
      const response = await request('POST', `/api/trips/${trip.id}/places`, adminId, {
        name: `Plats ${i}`, lat: 59, lng: 18,
      });
      expect(response.status).toBe(201);
      places.push(response.body);
    }
    expect(places.map((place) => place.show_weather)).toEqual([true, true, true, false]);
    expect(places.map((place) => place.is_main)).toEqual([true, false, false, false]);
    expect((await request('PATCH', `/api/trips/${trip.id}/places/${places[3].id}`, adminId, { show_weather: true })).status).toBe(409);
    expect((await request('POST', `/api/trips/${trip.id}/places`, adminId, { name: 'Extra', lat: 59, lng: 18, show_weather: true })).status).toBe(409);
    expect((await request('PATCH', `/api/trips/${trip.id}/places/${places[0].id}`, adminId, { show_weather: false })).body.show_weather).toBe(false);
    const updated = await request('PATCH', `/api/trips/${trip.id}/places/${places[3].id}`, adminId, { show_weather: true, is_main: true, sort: -1 });
    expect(updated.body).toEqual(expect.objectContaining({ show_weather: true, is_main: true }));
    expect((await request('PATCH', `/api/trips/${trip.id}/places/${places[3].id}`, adminId, { show_weather: 1 })).status).toBe(400);
    expect((await request('PATCH', `/api/trips/${trip.id}/places/${places[3].id}`, outsiderId, { show_weather: false })).status).toBe(404);
    expect((await request('PATCH', `/api/trips/${trip.id}/places/${places[3].id}`, adminId, { is_main: false })).status).toBe(409);
    const explicit = await request('POST', `/api/trips/${trip.id}/places`, adminId, {
      name: 'Extra plats', lat: 59, lng: 18, show_weather: false,
    });
    expect(explicit.body.show_weather).toBe(false);
    const order = [places[1].id, places[0].id, places[2].id, places[3].id, explicit.body.id];
    expect((await request('PUT', `/api/trips/${trip.id}/places/order`, adminId, { place_ids: order })).status).toBe(200);
    initializeDatabase();
    let listed = (await request('GET', `/api/trips/${trip.id}/places`, adminId)).body;
    expect(listed.map((place) => place.show_weather)).toEqual([true, false, true, true, false]);
    expect(listed.filter((place) => place.is_main).map((place) => place.id)).toEqual([places[3].id]);
    expect((await request('DELETE', `/api/trips/${trip.id}/places/${places[3].id}`, adminId)).status).toBe(204);
    listed = (await request('GET', `/api/trips/${trip.id}/places`, adminId)).body;
    expect(listed.filter((place) => place.is_main).map((place) => place.id)).toEqual([places[1].id]);
  });

  it('upgrades existing places using saved weather choices and the first place as main destination', async () => {
    const trip = await createProposal();
    const places = [];
    for (let i = 0; i < 5; i += 1) {
      places.push((await request('POST', `/api/trips/${trip.id}/places`, adminId, { name: `Plats ${i}`, lat: 59, lng: 18, show_weather: false })).body);
    }
    const other = await createProposal({ name: 'Andra resan' });
    const otherPlace = await request('POST', `/api/trips/${other.id}/places`, adminId, { name: 'Annan plats', lat: 59, lng: 18, show_weather: false });
    db.exec('DROP INDEX idx_trip_places_main; ALTER TABLE trip_places DROP COLUMN is_main');
    db.prepare('UPDATE trip_places SET show_weather = 1 WHERE trip_id = ? AND id != ?').run(trip.id, places[0].id);
    initializeDatabase();
    let listed = (await request('GET', `/api/trips/${trip.id}/places`, adminId)).body;
    expect(listed.map((place) => place.show_weather)).toEqual([false, true, true, true, false]);
    expect(listed.filter((place) => place.is_main).map((place) => place.id)).toEqual([places[0].id]);
    expect((await request('GET', `/api/trips/${other.id}/places`, adminId)).body[0]).toEqual(expect.objectContaining({ id: otherPlace.body.id, show_weather: false, is_main: true }));
    await request('PATCH', `/api/trips/${trip.id}/places/${places[3].id}`, adminId, { is_main: true });
    initializeDatabase();
    listed = (await request('GET', `/api/trips/${trip.id}/places`, adminId)).body;
    expect(listed.map((place) => place.show_weather)).toEqual([false, true, true, true, false]);
    expect(listed.filter((place) => place.is_main).map((place) => place.id)).toEqual([places[3].id]);
  });

  it('limits concurrent forecast selections and restores a main destination when places are recreated', async () => {
    const trip = await createProposal();
    const base = `/api/trips/${trip.id}/places`;
    const places = [];
    for (let i = 0; i < 5; i += 1) {
      places.push((await request('POST', base, adminId, { name: `Plats ${i}`, lat: 59, lng: 18 })).body);
    }
    await request('PATCH', `${base}/${places[0].id}`, adminId, { show_weather: false });
    const results = await Promise.all([
      request('PATCH', `${base}/${places[3].id}`, adminId, { show_weather: true }),
      request('PATCH', `${base}/${places[4].id}`, adminId, { show_weather: true }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect((await request('GET', base, adminId)).body.filter((place) => place.show_weather)).toHaveLength(3);
    for (const place of places) expect((await request('DELETE', `${base}/${place.id}`, adminId)).status).toBe(204);
    const replacement = await request('POST', base, adminId, { name: 'Ny', lat: 59, lng: 18, is_main: false, show_weather: false });
    expect(replacement.body).toEqual(expect.objectContaining({ is_main: true, show_weather: false }));
  });

  it('reorders places atomically, rejects stale or unauthorized orders and appends new places', async () => {
    const trip = await createProposal();
    await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId],
    });
    const ids = [];
    for (let index = 0; index < 4; index += 1) {
      const created = await request('POST', `/api/trips/${trip.id}/places`, adminId, { name: `Plats ${index}`, lat: 59, lng: 18 });
      ids.push(created.body.id);
    }
    const order = [ids[3], ids[1], ids[0], ids[2]];
    const path = `/api/trips/${trip.id}/places/order`;
    const reordered = await request('PUT', path, adminId, { place_ids: order });
    expect(reordered.status).toBe(200);
    expect(reordered.body.map((place) => place.id)).toEqual(order);
    expect((await request('GET', `/api/trips/${trip.id}/places`, adminId)).body.map((place) => place.id)).toEqual(order);
    expect((await request('PUT', path, adminId, { place_ids: [ids[0], ids[0], ids[2], ids[3]] })).status).toBe(409);
    expect((await request('PUT', path, adminId, { place_ids: ids.slice(0, 3) })).status).toBe(409);
    expect((await request('PUT', path, adminId, { place_ids: [ids[0], ids[1], ids[2], 999999] })).status).toBe(409);
    expect((await request('PUT', path, adminId, { place_ids: ['1'] })).status).toBe(400);
    expect((await request('PUT', path, outsiderId, { place_ids: ids })).status).toBe(404);
    expect((await request('GET', `/api/trips/${trip.id}/places`, adminId)).body.map((place) => place.id)).toEqual(order);
    const added = await request('POST', `/api/trips/${trip.id}/places`, adminId, { name: 'Sist', lat: 59, lng: 18 });
    expect((await request('GET', `/api/trips/${trip.id}/places`, adminId)).body.map((place) => place.id))
      .toEqual([...order, added.body.id]);
    db.prepare("UPDATE trips SET archived_at = '2027-01-01' WHERE id = ?").run(trip.id);
    expect((await request('PUT', path, adminId, { place_ids: [...order, added.body.id] })).status).toBe(409);
  });

  it('shows current forecasts even when the trip is far in the future', async () => {
    const futureDate = new Date(Date.now() + 180 * 86_400_000).toISOString().slice(0, 10);
    const now = new Date();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    const trip = await createProposal({ date_options: [{ start_date: futureDate, end_date: futureDate }] });
    const place = await request('POST', `/api/trips/${trip.id}/places`, adminId, {
      name: 'Test', lat: 27.7172, lng: 85.324,
    });
    expect(place.status).toBe(201);
    vi.stubEnv('WEATHER_USER_AGENT', 'Kvitt test');
    db.prepare('DELETE FROM weather_history_cache WHERE lat = ? AND lng = ?').run(27.717, 85.324);
    db.prepare('DELETE FROM weather_cache WHERE lat = ? AND lng = ?').run(27.717, 85.324);
    const utcMidnight = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
    const time = Array.from({ length: 360 }, (_, hour) => (utcMidnight - 5 * 86_400_000) / 1000 + hour * 3600);
    const originalFetch = globalThis.fetch;
    const openResponse = () => Promise.resolve(new Response(JSON.stringify({ hourly: {
      time, temperature_2m: time.map(() => 10), wind_speed_10m: time.map(() => 3),
      precipitation: time.map(() => 0), weather_code: time.map(() => 0), is_day: time.map(() => 1),
    } }), { status: 200 }));
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, options) => {
      if (String(input).startsWith('https://api.open-meteo.com/')) return openResponse();
      if (!String(input).startsWith('https://api.met.no/')) return originalFetch(input, options);
      return Promise.resolve(new Response(JSON.stringify({
        properties: { timeseries: [{ time: now.toISOString(), data: { instant: { details: { air_temperature: 10, wind_speed: 3 } } } }] },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    try {
      const response = await request('GET', `/api/trips/${trip.id}/places/${place.body.id}/weather`, adminId);
      expect(response.status).toBe(200);
      expect(response.body.forecast).toHaveLength(4);
      expect(response.body.forecast.at(-1).date).toBe(today);
      expect(response.body.time_zone).toBe('Asia/Kathmandu');
      expect(response.body.history_unavailable).toBe(false);
      expect(response.body.open_meteo_forecast).toHaveLength(8);
      expect(response.body.open_meteo_forecast[0].date).toBe(today);
      expect(response.body.yr_unavailable).toBe(false);
      expect((await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
        option_id: trip.date_options[0].id, participant_ids: [adminId],
      })).status).toBe(200);
      db.prepare('DELETE FROM weather_history_cache WHERE lat = ? AND lng = ?').run(27.717, 85.324);
      fetchSpy.mockImplementation((input, options) => {
        if (String(input).startsWith('https://api.open-meteo.com/')) return Promise.reject(new Error('offline'));
        return originalFetch(input, options);
      });
      const unavailable = await request('GET', `/api/trips/${trip.id}/places/${place.body.id}/weather`, adminId);
      expect(unavailable.status).toBe(200);
      expect(unavailable.body.history_unavailable).toBe(true);
      expect(unavailable.body.open_meteo_unavailable).toBe(true);
      expect(unavailable.body.forecast.map((day) => day.date)).toEqual([today]);
      db.prepare('DELETE FROM weather_cache WHERE lat = ? AND lng = ?').run(27.717, 85.324);
      fetchSpy.mockImplementation((input, options) => {
        if (String(input).startsWith('https://api.open-meteo.com/')) return openResponse();
        if (String(input).startsWith('https://api.met.no/')) return Promise.reject(new Error('offline'));
        return originalFetch(input, options);
      });
      const noYr = await request('GET', `/api/trips/${trip.id}/places/${place.body.id}/weather`, adminId);
      expect(noYr.status).toBe(200);
      expect(noYr.body.yr_unavailable).toBe(true);
      expect(noYr.body.open_meteo_forecast).toHaveLength(8);
      expect(noYr.body.forecast).toHaveLength(3);
      expect(fetchSpy).toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it('rejects date voting when not interested and deletes existing votes until interest returns', async () => {
    const trip = await createProposal();
    await inviteMember(trip.id);
    const firstId = trip.date_options[0].id;
    const secondId = trip.date_options[1].id;

    expect((await request('PUT', `/api/trips/${trip.id}/date-options/${firstId}/vote`, memberId, { answer: 'yes' })).status).toBe(200);
    expect((await request('PUT', `/api/trips/${trip.id}/date-options/${secondId}/vote`, memberId, { answer: 'maybe' })).status).toBe(200);

    const notInterested = await request('PUT', `/api/trips/${trip.id}/interest`, memberId, { interest: 'no' });
    expect(notInterested.status).toBe(200);
    expect(notInterested.body.my_interest).toBe('no');
    expect(notInterested.body.date_options.every((option) => option.my_answer === null)).toBe(true);
    expect(db.prepare('SELECT COUNT(*) AS count FROM trip_date_votes WHERE user_id = ? AND option_id IN (SELECT id FROM trip_date_options WHERE trip_id = ?)').get(memberId, trip.id).count).toBe(0);
    expect((await request('GET', '/api/trips', memberId)).body[0].my_unanswered_count).toBe(0);
    expect((await request('GET', '/api/trips', adminId)).body[0].my_unanswered_count).toBe(2);

    expect((await request('PUT', `/api/trips/${trip.id}/date-options/${firstId}/vote`, memberId, { answer: 'yes' })).status).toBe(409);

    const interested = await request('PUT', `/api/trips/${trip.id}/interest`, memberId, { interest: 'yes' });
    expect(interested.status).toBe(200);
    expect(interested.body.my_interest).toBe('yes');
    expect((await request('GET', '/api/trips', memberId)).body[0].my_unanswered_count).toBe(2);
    expect((await request('PUT', `/api/trips/${trip.id}/date-options/${firstId}/vote`, memberId, { answer: 'yes' })).status).toBe(200);
    expect((await request('GET', '/api/trips', memberId)).body[0].my_unanswered_count).toBe(1);
  });

  it('keeps the creator interested without restricting other admins', async () => {
    const trip = await createProposal();
    await inviteMember(trip.id);
    await request('PATCH', `/api/trips/${trip.id}/participants/${memberId}`, adminId, { role: 'admin' });
    await request('PATCH', `/api/trips/${trip.id}/participants/${adminId}`, adminId, { role: 'member' });

    for (const interest of ['maybe', 'no', null]) {
      const rejected = await request('PUT', `/api/trips/${trip.id}/interest`, adminId, { interest });
      expect(rejected.status).toBe(403);
      expect(rejected.body.error).toBe('Resans skapare måste vara intresserad.');
    }
    const creator = await request('PUT', `/api/trips/${trip.id}/interest`, adminId, { interest: 'yes' });
    expect(creator.body).toEqual(expect.objectContaining({ is_creator: true, my_role: 'member', my_interest: 'yes' }));

    for (const interest of ['maybe', 'no', null]) {
      const updated = await request('PUT', `/api/trips/${trip.id}/interest`, memberId, { interest });
      expect(updated.status).toBe(200);
      expect(updated.body).toEqual(expect.objectContaining({ is_creator: false, my_interest: interest }));
    }
  });

  it('repairs existing proposal creator interest without changing other participants', async () => {
    const trip = await createProposal();
    await inviteMember(trip.id);
    db.prepare('UPDATE trip_participants SET interest = ? WHERE trip_id = ? AND user_id = ?').run('no', trip.id, adminId);
    db.prepare('UPDATE trip_participants SET interest = ? WHERE trip_id = ? AND user_id = ?').run('maybe', trip.id, memberId);
    initializeDatabase();
    expect((await request('GET', `/api/trips/${trip.id}`, adminId)).body.participants)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ id: adminId, interest: 'yes' }),
        expect.objectContaining({ id: memberId, interest: 'maybe' }),
      ]));
  });

  it('restores creator interest when the creator rejoins through an invite', async () => {
    const trip = await createProposal();
    const invite = await inviteMember(trip.id);
    await request('PATCH', `/api/trips/${trip.id}/participants/${memberId}`, adminId, { role: 'admin' });
    expect((await request('DELETE', `/api/trips/${trip.id}/participants/${adminId}`, memberId)).status).toBe(200);
    expect((await request('POST', `/api/trip-invites/${invite.token}/accept`, adminId)).status).toBe(200);
    expect((await request('GET', `/api/trips/${trip.id}`, adminId)).body)
      .toEqual(expect.objectContaining({ is_creator: true, my_role: 'member', my_interest: 'yes' }));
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
    expect(info.body.trip.date_options.map((option) => option.id)).toEqual(trip.date_options.map((option) => option.id));
    expect(info.body.trip.date_options.map((option) => option.note)).toEqual(['Kristi himmelsfärd', null]);
    expect(isValidInviteToken(invite.body.token)).toBe(true);
    expect((await request('GET', '/api/trip-invites/not-a-real-token-123456')).status).toBe(410);
  });

  it('only registers Devbox test accounts in dev mode with a valid token', async () => {
    const trip = await createProposal();
    const invite = await request('POST', `/api/trips/${trip.id}/invite`, adminId);
    const previousMode = process.env.npm_lifecycle_event;
    const previousPhone = process.env.KVITT_PHONE_ENABLED;
    const body = { displayName: 'Testperson', phone: '+46-70-123 45 67', registration_token: invite.body.token };
    try {
      process.env.npm_lifecycle_event = 'test';
      expect((await request('POST', '/api/auth/devbox/register', null, body)).status).toBe(404);
      process.env.npm_lifecycle_event = 'dev';
      expect((await request('POST', '/api/auth/devbox/register', null, { ...body, registration_token: 'invalid' })).status).toBe(403);
      expect((await request('POST', '/api/auth/devbox/register', null, { ...body, displayName: '' })).status).toBe(400);

      const registered = await request('POST', '/api/auth/devbox/register', null, body);
      expect(registered.status).toBe(201);
      expect(registered.body.user).toEqual(expect.objectContaining({ full_name: 'Testperson', phone: body.phone }));
      const fake = db.prepare('SELECT name, public_key FROM passkeys WHERE user_id = ?').get(registered.body.user.id);
      expect(fake.name).toMatch(/Devbox/);
      expect(Buffer.from(fake.public_key, 'base64url')).toEqual(Buffer.from([0xff]));
      expect((await request('GET', '/api/auth/me', null, undefined, registered.body.token)).status).toBe(200);
      const accepted = await request('POST', `/api/trip-invites/${invite.body.token}/accept`, null, { interest: 'maybe' }, registered.body.token);
      expect(accepted.status).toBe(200);
      expect((await request('GET', `/api/trips/${trip.id}`, null, undefined, registered.body.token)).body.my_interest).toBe('maybe');

      process.env.KVITT_PHONE_ENABLED = 'false';
      const second = await request('POST', '/api/auth/devbox/register', null, { ...body, registration_token: ensureRegistrationAccessToken() });
      expect(second.status).toBe(201);
      expect(second.body.user.phone).toBeNull();
    } finally {
      if (previousMode === undefined) delete process.env.npm_lifecycle_event;
      else process.env.npm_lifecycle_event = previousMode;
      if (previousPhone === undefined) delete process.env.KVITT_PHONE_ENABLED;
      else process.env.KVITT_PHONE_ENABLED = previousPhone;
    }
  });

  it('rejects registered phone numbers in both registration paths', async () => {
    const previousMode = process.env.npm_lifecycle_event;
    const previousPhone = process.env.KVITT_PHONE_ENABLED;
    const previousFormat = process.env.KVITT_PHONE_FORMAT;
    try {
      process.env.npm_lifecycle_event = 'dev';
      process.env.KVITT_PHONE_ENABLED = 'true';
      process.env.KVITT_PHONE_FORMAT = 'swedish';
      db.prepare('UPDATE users SET phone = ? WHERE id = ?').run('070-123 45 67', memberId);
      const token = ensureRegistrationAccessToken();
      const body = { displayName: 'Testperson', phone: '+46 70 123 45 67', registration_token: token };
      for (const path of ['/api/auth/devbox/register', '/api/auth/passkey/register/options']) {
        const duplicate = await request('POST', path, null, body);
        expect(duplicate.status).toBe(409);
        expect(duplicate.body.error).toBe('Telefonnumret är redan registrerat. Logga in i stället.');
        expect((await request('POST', path, null, { ...body, registration_token: 'invalid' })).status).toBe(403);
        expect((await request('POST', path, null, { ...body, phone: '+46abcdef' })).status).toBe(400);
      }

      db.prepare('UPDATE users SET phone = ? WHERE id = ?').run('08-123 456', memberId);
      expect((await request('POST', '/api/auth/devbox/register', null, { ...body, phone: '0046 8 123 456' })).status).toBe(409);
      db.prepare('INSERT INTO users (full_name, phone, user_handle, is_placeholder) VALUES (?, ?, ?, 1)')
        .run('Platshållare', '+46 70 111 22 33', 'phone-test-placeholder');
      expect((await request('POST', '/api/auth/devbox/register', null, { ...body, phone: '0701112233' })).status).toBe(201);

      process.env.KVITT_PHONE_FORMAT = 'norwegian';
      db.prepare('UPDATE users SET phone = ? WHERE id = ?').run('123 45 678', memberId);
      expect((await request('POST', '/api/auth/devbox/register', null, { ...body, phone: '0047 123 45 678' })).status).toBe(409);
      expect((await request('POST', '/api/auth/devbox/register', null, { ...body, phone: '+47 123 45 679' })).status).toBe(201);
      expect((await request('POST', '/api/auth/devbox/register', null, { ...body, phone: '' })).status).toBe(201);
      process.env.KVITT_PHONE_ENABLED = 'false';
      expect((await request('POST', '/api/auth/devbox/register', null, { ...body, phone: '+47 123 45 678' })).status).toBe(201);
    } finally {
      if (previousMode === undefined) delete process.env.npm_lifecycle_event;
      else process.env.npm_lifecycle_event = previousMode;
      if (previousPhone === undefined) delete process.env.KVITT_PHONE_ENABLED;
      else process.env.KVITT_PHONE_ENABLED = previousPhone;
      if (previousFormat === undefined) delete process.env.KVITT_PHONE_FORMAT;
      else process.env.KVITT_PHONE_FORMAT = previousFormat;
    }
  });

  it('rechecks the phone number when a passkey registration completes', async () => {
    const previousPhone = process.env.KVITT_PHONE_ENABLED;
    const previousFormat = process.env.KVITT_PHONE_FORMAT;
    try {
      process.env.KVITT_PHONE_ENABLED = 'true';
      process.env.KVITT_PHONE_FORMAT = 'swedish';
      const optionsResponse = await request('POST', '/api/auth/passkey/register/options', null, {
        displayName: 'Testperson', phone: '070-123 45 67', registration_token: ensureRegistrationAccessToken(),
      });
      expect(optionsResponse.status).toBe(200);
      const { requestId, options } = optionsResponse.body;
      db.prepare('UPDATE users SET phone = ? WHERE id = ?').run('+46 70 123 45 67', memberId);
      const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      const jwk = publicKey.export({ format: 'jwk' });
      const credentialId = randomBytes(32);
      const cose = Buffer.concat([
        Buffer.from('a5010203262001215820', 'hex'), Buffer.from(jwk.x, 'base64url'),
        Buffer.from('225820', 'hex'), Buffer.from(jwk.y, 'base64url'),
      ]);
      const authData = Buffer.concat([
        createHash('sha256').update(options.rp.id).digest(), Buffer.from([0x45, 0, 0, 0, 0]),
        Buffer.alloc(16), Buffer.from([0, credentialId.length]), credentialId, cose,
      ]);
      const origin = process.env.PASSKEY_ORIGIN?.split(',')[0].trim() || 'http://localhost:5173';
      const response = {
        id: credentialId.toString('base64url'), rawId: credentialId.toString('base64url'), type: 'public-key',
        response: {
          clientDataJSON: Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: options.challenge, origin })).toString('base64url'),
          attestationObject: Buffer.from(isoCBOR.encode(new Map([
            ['fmt', 'none'], ['attStmt', new Map()], ['authData', new Uint8Array(authData)],
          ]))).toString('base64url'),
        },
      };
      const rejected = await request('POST', '/api/auth/passkey/register/verify', null, { requestId, response });
      expect(rejected.status).toBe(409);
      expect(rejected.body.error).toBe('Telefonnumret är redan registrerat. Logga in i stället.');
      expect(db.prepare('SELECT COUNT(*) AS count FROM users WHERE full_name = ?').get('Testperson').count).toBe(0);
    } finally {
      if (previousPhone === undefined) delete process.env.KVITT_PHONE_ENABLED;
      else process.env.KVITT_PHONE_ENABLED = previousPhone;
      if (previousFormat === undefined) delete process.env.KVITT_PHONE_FORMAT;
      else process.env.KVITT_PHONE_FORMAT = previousFormat;
    }
  });

  it('saves each invite response and lets existing participants update it', async () => {
    const trip = await createProposal();
    const invite = await request('POST', `/api/trips/${trip.id}/invite`, adminId);
    const thirdId = 96004;
    insertUser(thirdId, 'Tredje Medlem');

    for (const [userId, interest] of [[memberId, 'yes'], [outsiderId, 'maybe'], [thirdId, 'no']]) {
      const accepted = await request('POST', `/api/trip-invites/${invite.body.token}/accept`, userId, { interest });
      expect(accepted.body).toEqual({ trip_id: trip.id, trip_slug: trip.slug, already_participant: false });
      expect((await request('GET', `/api/trips/${trip.id}`, userId)).body.my_interest).toBe(interest);
    }

    const updated = await request('POST', `/api/trip-invites/${invite.body.token}/accept`, memberId, { interest: 'no' });
    expect(updated.body.already_participant).toBe(true);
    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).body.my_interest).toBe('no');
    await request('POST', `/api/trip-invites/${invite.body.token}/accept`, memberId);
    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).body.my_interest).toBe('no');
  });

  it('rejects invalid invite responses and protects the creator interest', async () => {
    const trip = await createProposal();
    const invite = await request('POST', `/api/trips/${trip.id}/invite`, adminId);
    for (const interest of ['invalid', null, 1]) {
      expect((await request('POST', `/api/trip-invites/${invite.body.token}/accept`, memberId, { interest })).status).toBe(400);
    }
    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).status).toBe(404);
    expect((await request('POST', `/api/trip-invites/${invite.body.token}/accept`, adminId, { interest: 'no' })).status).toBe(403);
    expect((await request('GET', `/api/trips/${trip.id}`, adminId)).body.my_interest).toBe('yes');
  });

  it('saves invitation date votes atomically and preserves unspecified votes', async () => {
    const trip = await createProposal();
    const invite = await request('POST', `/api/trips/${trip.id}/invite`, adminId);
    const path = `/api/trip-invites/${invite.body.token}/accept`;
    const [first, second] = trip.date_options.map((option) => option.id);
    const accepted = await request('POST', path, memberId, {
      interest: 'maybe',
      date_votes: [{ option_id: first, answer: 'yes' }, { option_id: second, answer: 'no' }],
    });
    expect(accepted.status).toBe(200);
    let detail = await request('GET', `/api/trips/${trip.id}`, memberId);
    expect(detail.body.date_options.map((option) => option.my_answer)).toEqual(['yes', 'no']);

    expect((await request('POST', path, memberId, {
      interest: 'yes', date_votes: [{ option_id: first, answer: 'maybe' }],
    })).status).toBe(200);
    detail = await request('GET', `/api/trips/${trip.id}`, memberId);
    expect(detail.body.date_options.map((option) => option.my_answer)).toEqual(['maybe', 'no']);

    expect((await request('POST', path, memberId, { interest: 'no' })).status).toBe(200);
    detail = await request('GET', `/api/trips/${trip.id}`, memberId);
    expect(detail.body.date_options.map((option) => option.my_answer)).toEqual([null, null]);
  });

  it('rejects invalid invitation date votes without joining or changing votes', async () => {
    const trip = await createProposal();
    const other = await createProposal({ name: 'Annan resa' });
    const invite = await request('POST', `/api/trips/${trip.id}/invite`, adminId);
    const path = `/api/trip-invites/${invite.body.token}/accept`;
    const first = trip.date_options[0].id;
    for (const body of [
      { interest: 'yes', date_votes: [{ option_id: other.date_options[0].id, answer: 'yes' }] },
      { interest: 'yes', date_votes: [{ option_id: first, answer: 'yes' }, { option_id: first, answer: 'no' }] },
      { interest: 'yes', date_votes: [{ option_id: first, answer: 'invalid' }] },
      { interest: 'no', date_votes: [{ option_id: first, answer: 'yes' }] },
      { date_votes: [{ option_id: first, answer: 'yes' }] },
    ]) {
      expect((await request('POST', path, outsiderId, body)).status).toBeGreaterThanOrEqual(400);
      expect((await request('GET', `/api/trips/${trip.id}`, outsiderId)).status).toBe(404);
    }
    const single = await createProposal({ date_options: [{ start_date: '2027-05-01', end_date: '2027-05-02' }] });
    const singleInvite = await request('POST', `/api/trips/${single.id}/invite`, adminId);
    expect((await request('POST', `/api/trip-invites/${singleInvite.body.token}/accept`, outsiderId, {
      interest: 'yes', date_votes: [{ option_id: single.date_options[0].id, answer: 'yes' }],
    })).status).toBe(409);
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

  it('allows only proposal admins to change the theme', async () => {
    const trip = await createProposal();
    await inviteMember(trip.id);
    expect((await request('PATCH', `/api/trips/${trip.id}`, memberId, { theme_color: 'aubergine' })).status).toBe(403);
    expect((await request('PATCH', `/api/trips/${trip.id}`, adminId, { theme_color: 42 })).status).toBe(400);
    expect((await request('PATCH', `/api/trips/${trip.id}`, adminId, { theme_color: 'x'.repeat(51) })).status).toBe(400);
    const updated = await request('PATCH', `/api/trips/${trip.id}`, adminId, { theme_color: 'aubergine' });
    expect(updated.body).toEqual(expect.objectContaining({ theme_color: 'aubergine', can_update_theme: true }));
    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).body.can_update_theme).toBe(false);
    expect((await request('GET', '/api/trips', adminId)).body[0].theme_color).toBe('aubergine');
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

describe('archiving trips', () => {
  it('archives an unlinked proposal, prevents changes and suspends invites until reactivation', async () => {
    const trip = await createProposal();
    expect(trip.can_archive).toBe(true);
    const invite = await inviteMember(trip.id);
    expect((await request('POST', `/api/trips/${trip.id}/archive`, memberId)).status).toBe(403);
    expect((await request('POST', `/api/trips/${trip.id}/archive`, outsiderId)).status).toBe(404);
    const archived = await request('POST', `/api/trips/${trip.id}/archive`, adminId);
    expect(archived.status).toBe(200);
    expect(archived.body).toEqual(expect.objectContaining({
      archived_at: expect.any(String), can_manage_archive: true, can_rename: false, can_update_theme: false, invite: null,
      can_archive: false,
    }));
    expect((await request('GET', '/api/trips', memberId)).body[0].archived_at).toBeTruthy();
    expect((await request('GET', `/api/trip-invites/${invite.token}`)).status).toBe(410);
    expect(isValidInviteToken(invite.token)).toBe(false);
    expect((await request('POST', `/api/trip-invites/${invite.token}/accept`, outsiderId)).status).toBe(410);
    const mutations = [
      ['PATCH', `/api/trips/${trip.id}`, { name: 'Nytt namn' }],
      ['PUT', `/api/trips/${trip.id}/interest`, { interest: 'yes' }],
      ['PUT', `/api/trips/${trip.id}/date-options/${trip.date_options[0].id}/vote`, { answer: 'yes' }],
      ['POST', `/api/trips/${trip.id}/date-options`, { start_date: '2027-06-01', end_date: '2027-06-02' }],
      ['POST', `/api/trips/${trip.id}/confirm`, { option_id: trip.date_options[0].id, participant_ids: [adminId] }],
      ['PATCH', `/api/trips/${trip.id}/participants/${memberId}`, { role: 'admin' }],
    ];
    for (const [method, path, body] of mutations) {
      expect((await request(method, path, adminId, body)).status).toBe(409);
    }
    expect((await request('POST', `/api/trips/${trip.id}/unarchive`, memberId)).status).toBe(403);
    const restored = await request('POST', `/api/trips/${trip.id}/unarchive`, adminId);
    expect(restored.body).toEqual(expect.objectContaining({ archived_at: null, can_rename: true }));
    expect((await request('GET', `/api/trip-invites/${invite.token}`)).status).toBe(200);
    expect(isValidInviteToken(invite.token)).toBe(true);
  });

  it('enforces group ownership and zero balances, then archives and restores both records', async () => {
    const trip = await createProposal();
    await inviteMember(trip.id);
    const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId, memberId],
    });
    const groupId = confirmed.body.group.id;
    expect(confirmed.body.can_archive).toBe(true);
    db.prepare("UPDATE trip_participants SET role = 'admin' WHERE trip_id = ? AND user_id = ?").run(trip.id, memberId);
    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).body.can_manage_archive).toBe(false);
    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).body.can_archive).toBe(false);
    expect((await request('POST', `/api/trips/${trip.id}/archive`, memberId)).status).toBe(403);
    const expenseId = db.prepare("INSERT INTO expenses (group_id, title, amount, paid_by_user_id) VALUES (?, 'Test', 100, ?)")
      .run(groupId, adminId).lastInsertRowid;
    db.prepare('INSERT INTO expense_splits (expense_id, user_id, amount_owed) VALUES (?, ?, ?)')
      .run(expenseId, adminId, 50);
    db.prepare('INSERT INTO expense_splits (expense_id, user_id, amount_owed) VALUES (?, ?, ?)')
      .run(expenseId, memberId, 50);
    const outstanding = await request('GET', `/api/trips/${trip.id}`, adminId);
    expect(outstanding.body.group.balances).toEqual([
      { id: adminId, full_name: 'Anna Admin', balance: 50 },
      { id: memberId, full_name: 'Erik Medlem', balance: -50 },
    ]);
    expect(outstanding.body.can_archive).toBe(false);
    expect((await request('POST', `/api/trips/${trip.id}/archive`, adminId)).status).toBe(409);
    expect(db.prepare('SELECT archived_at FROM trips WHERE id = ?').get(trip.id).archived_at).toBeNull();
    expect(db.prepare('SELECT archived_at FROM groups WHERE id = ?').get(groupId).archived_at).toBeNull();
    db.prepare('INSERT INTO settlements (group_id, payer_id, receiver_id, amount) VALUES (?, ?, ?, 50)')
      .run(groupId, memberId, adminId);
    const settled = await request('GET', `/api/trips/${trip.id}`, adminId);
    expect(settled.body.group.balances.map((member) => member.balance)).toEqual([0, 0]);
    expect(settled.body.can_archive).toBe(true);
    expect((await request('POST', `/api/trips/${trip.id}/archive`, adminId)).status).toBe(200);
    expect(db.prepare('SELECT archived_at FROM groups WHERE id = ?').get(groupId).archived_at).toBeTruthy();
    expect((await request('GET', `/api/groups/by-id/${groupId}/activity`, adminId)).body.archived_at).toBeTruthy();
    expect((await request('PATCH', `/api/groups/${groupId}`, adminId, { theme_color: 'aubergine' })).status).toBe(409);
    expect((await request('POST', `/api/trips/${trip.id}/unarchive`, memberId)).status).toBe(403);
    expect((await request('POST', `/api/trips/${trip.id}/unarchive`, adminId)).body.archived_at).toBeNull();
    expect(db.prepare('SELECT archived_at FROM groups WHERE id = ?').get(groupId).archived_at).toBeNull();
    expect((await request('GET', `/api/groups/by-id/${groupId}/activity`, adminId)).body.archived_at).toBeNull();
  });

  it('does not expose Kvitt balances to a trip participant who is no longer a group member', async () => {
    const trip = await createProposal();
    await inviteMember(trip.id);
    const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId, memberId],
    });
    expect(confirmed.status).toBe(200);
    db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(confirmed.body.group.id, memberId);
    const former = await request('GET', `/api/trips/${trip.id}`, memberId);
    expect(former.status).toBe(200);
    expect(former.body.group.balances).toBeNull();
    expect(former.body.can_archive).toBe(false);
  });

  it('reactivates a linked trip when its group is reactivated in either Kvitt interface', async () => {
    const trip = await createProposal();
    const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId],
    });
    const groupId = confirmed.body.group.id;
    db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(adminId);
    for (const path of [`/api/groups/${groupId}/unarchive`, `/api/admin/groups/${groupId}/unarchive`]) {
      expect((await request('POST', `/api/trips/${trip.id}/archive`, adminId)).status).toBe(200);
      expect((await request('POST', path, adminId)).status).toBe(200);
      expect((await request('GET', `/api/trips/${trip.id}`, adminId)).body.archived_at).toBeNull();
      expect(db.prepare('SELECT archived_at FROM groups WHERE id = ?').get(groupId).archived_at).toBeNull();
    }
  });
});

describe('confirming a trip', () => {
  it('adds Kvitt members to the linked trip without duplicates or affecting unrelated groups', async () => {
    const trip = await createProposal();
    const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId],
    });
    expect(confirmed.status).toBe(200);
    const groupId = confirmed.body.group.id;
    const added = await request('POST', `/api/groups/${groupId}/members`, adminId, { user_id: memberId });
    expect(added.status).toBe(201);
    const memberTrip = await request('GET', `/api/trips/${trip.id}`, memberId);
    expect(memberTrip.status).toBe(200);
    expect(memberTrip.body.my_role).toBe('member');
    expect(memberTrip.body.can_rename).toBe(false);
    expect(memberTrip.body.participants.map((person) => person.id).sort()).toEqual([adminId, memberId]);
    expect((await request('GET', '/api/trips', memberId)).body.map((entry) => entry.id)).toContain(trip.id);
    expect((await request('POST', `/api/groups/${groupId}/members`, adminId, { user_id: memberId })).status).toBe(409);
    expect(db.prepare('SELECT COUNT(*) AS count FROM trip_participants WHERE trip_id = ? AND user_id = ?').get(trip.id, memberId).count).toBe(1);

    const unrelated = await request('POST', '/api/groups', adminId, { name: 'Vanlig grupp' });
    expect(unrelated.status).toBe(201);
    expect((await request('POST', `/api/groups/${unrelated.body.id}/members`, adminId, { user_id: outsiderId })).status).toBe(201);
    expect((await request('GET', `/api/trips/${trip.id}`, outsiderId)).status).toBe(404);
    expect(db.prepare('SELECT 1 FROM trip_participants WHERE user_id = ?').get(outsiderId)).toBeUndefined();
  });

  it('syncs Kvitt invite joins and placeholder claims to the linked trip', async () => {
    const trip = await createProposal();
    const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId],
    });
    expect(confirmed.status).toBe(200);
    const groupId = confirmed.body.group.id;
    const invite = await request('POST', `/api/groups/${groupId}/invite`, adminId);
    expect(invite.status).toBe(201);
    expect((await request('POST', `/api/invite/${invite.body.token}/accept`, memberId, {})).status).toBe(200);
    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).status).toBe(200);
    const placeholder = await request('POST', `/api/groups/${groupId}/members/placeholder`, adminId, { display_name: 'Olle Utanför' });
    expect(placeholder.status).toBe(201);
    expect((await request('GET', `/api/trips/${trip.id}`, adminId)).body.participants.map((person) => person.id)).toContain(placeholder.body.id);
    const accepted = await request('POST', `/api/invite/${invite.body.token}/accept`, outsiderId, { placeholder_id: placeholder.body.id });
    expect(accepted.status).toBe(200);
    const joined = await request('GET', `/api/trips/${trip.id}`, outsiderId);
    expect(joined.status).toBe(200);
    expect(joined.body.participants.map((person) => person.id).sort()).toEqual([adminId, memberId, outsiderId]);
    expect(joined.body.my_role).toBe('member');
  });

  it('backfills missed group members on restart even with Tripp disabled, preserving existing participants', async () => {
    const trip = await createProposal();
    await inviteMember(trip.id);
    const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId, memberId],
    });
    expect(confirmed.status).toBe(200);
    const groupId = confirmed.body.group.id;
    db.prepare("UPDATE trip_participants SET role = 'admin', interest = 'no', joined_at = '2026-01-01 12:00:00' WHERE trip_id = ? AND user_id = ?").run(trip.id, memberId);
    const existing = db.prepare('SELECT user_id, role, interest, joined_at FROM trip_participants WHERE trip_id = ? ORDER BY user_id').all(trip.id);
    db.exec('DROP TRIGGER sync_group_member_to_trip');
    try {
      expect((await request('POST', `/api/groups/${groupId}/members`, adminId, { user_id: outsiderId })).status).toBe(201);
      db.prepare("UPDATE group_members SET joined_at = '2026-02-01 12:00:00' WHERE group_id = ? AND user_id = ?").run(groupId, outsiderId);
      expect((await request('GET', `/api/trips/${trip.id}`, outsiderId)).status).toBe(404);
      process.env.TRIPP_ENABLED = 'false';
      initializeDatabase();
      initializeDatabase();
      expect(db.prepare('SELECT user_id, role, interest, joined_at FROM trip_participants WHERE trip_id = ? ORDER BY user_id').all(trip.id)).toEqual([
        ...existing,
        { user_id: outsiderId, role: 'member', interest: null, joined_at: '2026-02-01 12:00:00' },
      ]);
      expect((await request('GET', `/api/trips/${trip.id}`, outsiderId)).status).toBe(200);
      db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(groupId, memberId);
      expect((await request('POST', `/api/groups/${groupId}/members`, adminId, { user_id: memberId })).status).toBe(201);
      expect(db.prepare('SELECT user_id, role, interest, joined_at FROM trip_participants WHERE trip_id = ? AND user_id = ?').get(trip.id, memberId)).toEqual(existing[1]);
    } finally {
      process.env.TRIPP_ENABLED = 'true';
      initializeDatabase();
    }
  });

  it('rolls back the Kvitt membership if adding the linked trip participant fails', async () => {
    const trip = await createProposal();
    const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId],
    });
    expect(confirmed.status).toBe(200);
    const groupId = confirmed.body.group.id;
    db.exec(`
      CREATE TRIGGER reject_trip_participant_test BEFORE INSERT ON trip_participants
      WHEN NEW.user_id = ${memberId}
      BEGIN SELECT RAISE(ABORT, 'Participant insertion failed'); END;
    `);
    try {
      expect((await request('POST', `/api/groups/${groupId}/members`, adminId, { user_id: memberId })).status).toBe(500);
      expect(db.prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?').get(groupId, memberId)).toBeUndefined();
      expect(db.prepare('SELECT 1 FROM trip_participants WHERE trip_id = ? AND user_id = ?').get(trip.id, memberId)).toBeUndefined();
    } finally {
      db.exec('DROP TRIGGER reject_trip_participant_test');
    }
  });

  it('allows only the group owner to edit confirmed descriptions without changing the linked name', async () => {
    const trip = await createProposal({ description: 'Original' });
    await inviteMember(trip.id);
    const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId, memberId],
    });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.can_edit_description).toBe(true);
    const groupId = confirmed.body.group.id;
    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).body.can_edit_description).toBe(false);
    expect((await request('PATCH', `/api/trips/${trip.id}`, memberId, { description: 'Nekad' })).status).toBe(403);
    db.prepare("UPDATE trip_participants SET role = 'admin' WHERE trip_id = ? AND user_id = ?").run(trip.id, memberId);
    expect((await request('PATCH', `/api/trips/${trip.id}`, memberId, { description: 'Nekad' })).status).toBe(403);
    expect((await request('PATCH', `/api/trips/${trip.id}`, adminId, { description: 'x'.repeat(1001) })).status).toBe(400);
    expect((await request('PATCH', `/api/trips/${trip.id}`, adminId, { description: 'Nekad', area: 'Nytt område' })).status).toBe(409);
    const updated = await request('PATCH', `/api/trips/${trip.id}`, adminId, { description: '  Rad 1\nRad 2  ' });
    expect(updated.status).toBe(200);
    expect(updated.body).toEqual(expect.objectContaining({ name: trip.name, slug: trip.slug, description: '  Rad 1\nRad 2  ' }));
    expect((await request('GET', `/api/trips/${trip.id}`, adminId)).body.description).toBe('  Rad 1\nRad 2  ');
    expect((await request('GET', `/api/groups/${groupId}`, adminId)).body.name).toBe(trip.name);
    const combined = await request('PATCH', `/api/trips/${trip.id}`, adminId, { name: 'Nytt resnamn', description: null });
    expect(combined.status).toBe(200);
    expect(combined.body).toEqual(expect.objectContaining({ name: 'Nytt resnamn', description: null }));
    expect((await request('GET', `/api/groups/${groupId}`, adminId)).body.name).toBe('Nytt resnamn');
    db.prepare('UPDATE groups SET archived_at = CURRENT_TIMESTAMP WHERE id = ?').run(groupId);
    expect((await request('GET', `/api/trips/${trip.id}`, adminId)).body.can_edit_description).toBe(false);
    expect((await request('PATCH', `/api/trips/${trip.id}`, adminId, { description: 'Nekad' })).status).toBe(409);
  });

  it('synchronizes names and slugs in both directions and preserves rename permissions', async () => {
    const trip = await createProposal({ name: 'Klätterresa' });
    await inviteMember(trip.id);
    const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId, memberId],
    });
    const groupId = confirmed.body.group.id;
    expect(confirmed.body).toEqual(expect.objectContaining({ name: 'Klätterresa', slug: 'klatterresa', can_rename: true }));
    expect(confirmed.body.group.slug).toBe('klatterresa');
    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).body.can_rename).toBe(false);
    expect((await request('PATCH', `/api/trips/${trip.id}`, memberId, { name: 'Nekad' })).status).toBe(403);
    expect((await request('PATCH', `/api/groups/${groupId}`, memberId, { name: 'Nekad' })).status).toBe(403);
    db.prepare("UPDATE trip_participants SET role = 'admin' WHERE trip_id = ? AND user_id = ?").run(trip.id, memberId);
    expect((await request('PATCH', `/api/trips/${trip.id}`, memberId, { name: 'Nekad' })).status).toBe(403);

    await createProposal({ name: 'Rjukan' });
    const groupRename = await request('PATCH', `/api/groups/${groupId}`, adminId, { name: 'Rjukan' });
    expect(groupRename.body.slug).toBe('rjukan-1');
    const afterGroup = (await request('GET', `/api/trips/${trip.id}`, adminId)).body;
    expect(afterGroup).toEqual(expect.objectContaining({ name: 'Rjukan', slug: 'rjukan-1' }));
    expect((await request('GET', `/api/trips/by-slug/${afterGroup.slug}`, adminId)).body.id).toBe(trip.id);
    expect((await request('GET', `/api/groups/by-id/${groupId}/activity`, adminId)).body).toEqual(expect.objectContaining({ name: 'Rjukan', slug: 'rjukan-1' }));

    const tripRename = await request('PATCH', `/api/trips/${trip.id}`, adminId, { name: 'Lofoten' });
    expect(tripRename.body).toEqual(expect.objectContaining({ name: 'Lofoten', slug: 'lofoten' }));
    expect((await request('GET', `/api/groups/${groupId}`, adminId)).body).toEqual(expect.objectContaining({ name: 'Lofoten', slug: 'lofoten' }));
    db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(adminId);
    expect((await request('PUT', `/api/admin/groups/${groupId}`, adminId, { name: 'Alperna' })).status).toBe(200);
    expect((await request('GET', `/api/trips/${trip.id}`, adminId)).body).toEqual(expect.objectContaining({ name: 'Alperna', slug: 'alperna' }));
    db.prepare("UPDATE groups SET archived_at = CURRENT_TIMESTAMP WHERE id = ?").run(groupId);
    expect((await request('PATCH', `/api/trips/${trip.id}`, adminId, { name: 'Nekad' })).status).toBe(409);
  });

  it('shares the selected theme with the Kvitt group in both directions', async () => {
    const trip = await createProposal();
    await inviteMember(trip.id);
    await request('PATCH', `/api/trips/${trip.id}`, adminId, { theme_color: 'aubergine' });
    const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId, memberId],
    });
    expect(confirmed.status).toBe(200);
    const groupId = confirmed.body.group.id;
    expect(confirmed.body.theme_color).toBe('aubergine');
    expect(confirmed.body.group.is_owner).toBe(true);
    expect((await request('GET', `/api/groups/${groupId}`, adminId)).body.theme_color).toBe('aubergine');

    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).body.can_update_theme).toBe(false);
    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).body.group.is_owner).toBe(false);
    expect((await request('PATCH', `/api/groups/${groupId}`, memberId, { theme_color: 'terracotta' })).status).toBe(403);
    expect((await request('GET', `/api/groups/${groupId}`, adminId)).body.theme_color).toBe('aubergine');
    expect((await request('PATCH', `/api/groups/${groupId}`, adminId, { theme_color: 'terracotta' })).status).toBe(200);
    expect((await request('GET', `/api/groups/${groupId}/activity`, adminId)).body.theme_color).toBe('terracotta');
    const fromKvitt = await request('GET', `/api/trips/${trip.id}`, adminId);
    expect(fromKvitt.body).toEqual(expect.objectContaining({ theme_color: 'terracotta', can_update_theme: true }));
    expect((await request('GET', '/api/trips', adminId)).body[0].theme_color).toBe('terracotta');

    expect((await request('PATCH', `/api/groups/${groupId}`, adminId, { theme_color: 'fjord-teal' })).status).toBe(200);
    expect((await request('GET', `/api/groups/${groupId}`, memberId)).body.theme_color).toBe('fjord-teal');
    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).body.theme_color).toBe('fjord-teal');

    await request('PATCH', `/api/groups/${groupId}`, adminId, { theme_color: null });
    expect((await request('GET', `/api/groups/${groupId}/activity`, adminId)).body.theme_color).toBeNull();
    const reset = (await request('GET', `/api/trips/${trip.id}`, adminId)).body;
    expect(reset.theme_color).toBeNull();
    expect(reset.theme_reference_id).toBe(groupId);
    expect(getTripTheme(reset).id).toBe(getThemeForGroup({ id: groupId }).id);
    expect((await request('GET', '/api/trips', adminId)).body[0].theme_reference_id).toBe(groupId);

    db.prepare("UPDATE trip_participants SET role = 'admin' WHERE trip_id = ? AND user_id = ?").run(trip.id, memberId);
    db.prepare("UPDATE trip_participants SET role = 'member' WHERE trip_id = ? AND user_id = ?").run(trip.id, adminId);
    const ownerWithoutTripAdmin = (await request('GET', `/api/trips/${trip.id}`, adminId)).body;
    expect(ownerWithoutTripAdmin.group.is_owner).toBe(true);
    expect(ownerWithoutTripAdmin.can_update_theme).toBe(true);
    expect(ownerWithoutTripAdmin.can_manage_archive).toBe(false);
    const nonOwnerTripAdmin = (await request('GET', `/api/trips/${trip.id}`, memberId)).body;
    expect(nonOwnerTripAdmin.group.is_owner).toBe(false);
    expect(nonOwnerTripAdmin.can_update_theme).toBe(false);

    db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(groupId, memberId);
    expect((await request('GET', `/api/trips/${trip.id}`, memberId)).body.can_update_theme).toBe(false);
    expect((await request('PATCH', `/api/groups/${groupId}`, memberId, { theme_color: 'aubergine' })).status).toBe(403);
    db.prepare("UPDATE groups SET archived_at = CURRENT_TIMESTAMP WHERE id = ?").run(groupId);
    expect((await request('GET', `/api/trips/${trip.id}`, adminId)).body.can_update_theme).toBe(false);
    expect((await request('PATCH', `/api/groups/${groupId}`, adminId, { theme_color: 'aubergine' })).status).toBe(409);
  });

  it('preserves the automatically selected proposal color on confirmation', async () => {
    for (let index = 0; index < GROUP_THEMES.length; index += 1) {
      const trip = await createProposal();
      const expected = getThemeForGroup({ id: trip.id });
      const { id, base } = expected;
      expect(getTripTheme(trip)).toEqual(expect.objectContaining({ id, base }));
      const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
        option_id: trip.date_options[0].id, participant_ids: [adminId],
      });
      expect(confirmed.status).toBe(200);
      expect(confirmed.body.theme_color).toBe(expected.id);
      expect(getTripTheme(confirmed.body)).toEqual(expect.objectContaining({ id, base }));
    }
  });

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
    const trip = await createProposal();
    for (const option of trip.date_options) {
      expect((await request('DELETE', `/api/trips/${trip.id}/date-options/${option.id}`, adminId)).status).toBe(200);
    }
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
    expect(confirmed.body.group.name).toBe(trip.name);
    expect(confirmed.body.name).toBe(trip.name);
  });

  it('only deletes an archived proposal as a trip admin', async () => {
    const trip = await createProposal();
    await inviteMember(trip.id);
    expect((await request('DELETE', `/api/trips/${trip.id}`, adminId)).status).toBe(409);
    expect((await request('GET', `/api/trips/${trip.id}`, adminId)).status).toBe(200);
    expect((await request('POST', `/api/trips/${trip.id}/archive`, adminId)).status).toBe(200);
    expect((await request('DELETE', `/api/trips/${trip.id}`, memberId)).status).toBe(403);
    expect((await request('DELETE', `/api/trips/${trip.id}`, outsiderId)).status).toBe(404);
    expect((await request('DELETE', `/api/trips/${trip.id}`, adminId)).status).toBe(204);
    expect((await request('GET', `/api/trips/${trip.id}`, adminId)).status).toBe(404);
  });

  it('deletes an archived linked trip and its Kvitt group only as group owner with settled balances', async () => {
    const trip = await createProposal();
    await inviteMember(trip.id);
    const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId, memberId],
    });
    const groupId = confirmed.body.group.id;
    db.prepare("UPDATE trip_participants SET role = 'admin' WHERE trip_id = ? AND user_id = ?").run(trip.id, memberId);
    const expenseId = db.prepare("INSERT INTO expenses (group_id, title, amount, paid_by_user_id) VALUES (?, 'Test', 100, ?)")
      .run(groupId, adminId).lastInsertRowid;
    db.prepare('INSERT INTO expense_splits (expense_id, user_id, amount_owed) VALUES (?, ?, ?)')
      .run(expenseId, memberId, 100);
    db.prepare('INSERT INTO settlements (group_id, payer_id, receiver_id, amount) VALUES (?, ?, ?, 100)')
      .run(groupId, memberId, adminId);
    expect((await request('POST', `/api/groups/${groupId}/invite`, adminId)).status).toBe(201);
    const unrelated = await request('POST', '/api/groups', adminId, { name: 'Behåll gruppen' });
    expect(unrelated.status).toBe(201);
    expect((await request('DELETE', `/api/trips/${trip.id}`, adminId)).status).toBe(409);
    expect((await request('POST', `/api/trips/${trip.id}/archive`, adminId)).status).toBe(200);
    expect((await request('DELETE', `/api/trips/${trip.id}`, memberId)).status).toBe(403);
    db.prepare('UPDATE settlements SET amount = 90 WHERE group_id = ?').run(groupId);
    expect((await request('DELETE', `/api/trips/${trip.id}`, adminId)).status).toBe(409);
    expect((await request('GET', `/api/trips/${trip.id}`, adminId)).status).toBe(200);
    expect((await request('GET', `/api/groups/${groupId}`, adminId)).status).toBe(200);
    db.prepare('UPDATE settlements SET amount = 100 WHERE group_id = ?').run(groupId);
    expect((await request('DELETE', `/api/trips/${trip.id}`, adminId)).status).toBe(204);
    expect((await request('GET', `/api/trips/${trip.id}`, adminId)).status).toBe(404);
    expect((await request('GET', `/api/groups/${groupId}`, adminId)).status).toBe(404);
    expect((await request('GET', '/api/groups', adminId)).body.map((group) => group.id)).not.toContain(groupId);
    expect(db.prepare('SELECT COUNT(*) AS count FROM group_members WHERE group_id = ?').get(groupId).count).toBe(0);
    expect(db.prepare('SELECT COUNT(*) AS count FROM group_invites WHERE group_id = ?').get(groupId).count).toBe(0);
    expect(db.prepare('SELECT COUNT(*) AS count FROM expenses WHERE group_id = ?').get(groupId).count).toBe(0);
    expect(db.prepare('SELECT COUNT(*) AS count FROM expense_splits WHERE expense_id = ?').get(expenseId).count).toBe(0);
    expect(db.prepare('SELECT COUNT(*) AS count FROM settlements WHERE group_id = ?').get(groupId).count).toBe(0);
    expect((await request('GET', `/api/groups/${unrelated.body.id}`, adminId)).status).toBe(200);
    const logs = db.prepare("SELECT event_type, entity_id, metadata_json FROM activity_logs WHERE event_type IN ('trip.deleted', 'group.deleted') ORDER BY id").all();
    expect(logs.map((log) => [log.event_type, log.entity_id])).toEqual([['trip.deleted', trip.id], ['group.deleted', groupId]]);
    expect(JSON.parse(logs[1].metadata_json)).toEqual({ name: trip.name, slug: confirmed.body.group.slug, source: 'tripp' });
  });

  it('rolls back the trip deletion if deleting its linked Kvitt group fails', async () => {
    const trip = await createProposal();
    const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId],
    });
    expect(confirmed.status).toBe(200);
    const groupId = confirmed.body.group.id;
    expect((await request('POST', `/api/trips/${trip.id}/archive`, adminId)).status).toBe(200);
    db.exec(`
      CREATE TRIGGER reject_group_deletion_test BEFORE DELETE ON groups
      WHEN OLD.id = ${groupId}
      BEGIN SELECT RAISE(ABORT, 'Group deletion failed'); END;
    `);
    try {
      expect((await request('DELETE', `/api/trips/${trip.id}`, adminId)).status).toBe(500);
      expect((await request('GET', `/api/trips/${trip.id}`, adminId)).status).toBe(200);
      expect((await request('GET', `/api/groups/${groupId}`, adminId)).status).toBe(200);
      expect(db.prepare('SELECT COUNT(*) AS count FROM trip_participants WHERE trip_id = ?').get(trip.id).count).toBe(1);
      expect(db.prepare("SELECT COUNT(*) AS count FROM activity_logs WHERE event_type IN ('trip.deleted', 'group.deleted')").get().count).toBe(0);
    } finally {
      db.exec('DROP TRIGGER reject_group_deletion_test');
    }
    expect((await request('DELETE', `/api/trips/${trip.id}`, adminId)).status).toBe(204);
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
    expect((await request('PUT', `/api/trips/${trip.id}/interest`, null, { interest: 'yes' }, secret)).status).toBe(200);
    expect((await request('PUT', `/api/trips/${trip.id}/interest`, null, { interest: 'maybe' }, secret)).status).toBe(403);
  });

  it('requires trips:read to read and trips:write to change', async () => {
    const trip = await createProposal();
    const readOnly = insertApiToken(['trips:read']);
    expect((await request('GET', `/api/trips/${trip.id}`, null, undefined, readOnly)).status).toBe(200);
    expect((await request('PUT', `/api/trips/${trip.id}/interest`, null, { interest: 'no' }, readOnly)).status).toBe(403);
    expect((await request('PUT', `/api/trips/${trip.id}/notes`, null, { notes: 'Nekad', previous_notes: null }, readOnly)).status).toBe(403);
    const none = insertApiToken(['groups:read']);
    expect((await request('GET', '/api/trips', null, undefined, none)).status).toBe(403);
  });

  it('enforces trip scopes for list items and places', async () => {
    const trip = await createProposal();
    await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId],
    });
    const base = `/api/trips/${trip.id}`;
    const list = (await request('POST', `${base}/lists`, adminId, { name: 'Att handla' })).body;
    const readOnly = insertApiToken(['trips:read']);
    const writeOnly = insertApiToken(['trips:write']);
    expect((await request('GET', `${base}/lists`, null, undefined, readOnly)).status).toBe(200);
    expect((await request('POST', `${base}/lists/${list.id}/items`, null, { text: 'Kaffe' }, readOnly)).status).toBe(403);
    expect((await request('POST', `${base}/places`, null, { name: 'Plats', lat: 59, lng: 18 }, readOnly)).status).toBe(403);
    expect((await request('GET', `${base}/lists`, null, undefined, writeOnly)).status).toBe(403);
    expect((await request('POST', `${base}/lists/${list.id}/items`, null, { text: 'Kaffe' }, writeOnly)).status).toBe(201);
    expect((await request('POST', `${base}/places/resolve`, null, { input: '59, 18' }, writeOnly)).body).toEqual({ lat: 59, lng: 18 });
    expect((await request('POST', `${base}/places`, null, { name: 'Plats', lat: 59, lng: 18 }, writeOnly)).status).toBe(201);
  });
});

describe('shared trip lists', () => {
  it('orders lists by their latest successful change and keeps that order across restarts', async () => {
    const trip = await createProposal();
    const base = `/api/trips/${trip.id}/lists`;
    const first = (await request('POST', base, adminId, { name: 'Första' })).body;
    const second = (await request('POST', base, adminId, { name: 'Andra' })).body;
    const order = async () => (await request('GET', base, adminId)).body.map((list) => list.id);
    const firstPath = `${base}/${first.id}`;
    const secondPath = `${base}/${second.id}`;
    expect(await order()).toEqual([second.id, first.id]);
    expect((await request('PATCH', firstPath, adminId, { name: 'Ändrad' })).status).toBe(200);
    expect(await order()).toEqual([first.id, second.id]);
    const item = await request('POST', `${secondPath}/items`, adminId, { text: 'Sak' });
    expect(item.status).toBe(201);
    expect(await order()).toEqual([second.id, first.id]);
    expect((await request('POST', `${firstPath}/items`, adminId, { text: 'Annan' })).status).toBe(201);
    expect(await order()).toEqual([first.id, second.id]);
    expect((await request('PATCH', `${secondPath}/items/${item.body.id}`, adminId, { checked: true })).status).toBe(200);
    expect(await order()).toEqual([second.id, first.id]);
    expect((await request('PATCH', firstPath, adminId, { name: 'Ändrad igen' })).status).toBe(200);
    expect((await request('PUT', `${secondPath}/items/order`, adminId, { item_ids: [item.body.id] })).status).toBe(204);
    expect(await order()).toEqual([second.id, first.id]);
    expect((await request('PATCH', firstPath, adminId, { name: 'Sista' })).status).toBe(200);
    expect((await request('DELETE', `${secondPath}/items/${item.body.id}`, adminId)).status).toBe(204);
    expect(await order()).toEqual([second.id, first.id]);
    expect((await request('PATCH', firstPath, adminId, { name: '' })).status).toBe(400);
    expect(await order()).toEqual([second.id, first.id]);
    initializeDatabase();
    expect(await order()).toEqual([second.id, first.id]);
  });

  it('upgrades existing lists using the latest available creation date', async () => {
    const trip = await createProposal();
    const base = `/api/trips/${trip.id}/lists`;
    const first = (await request('POST', base, adminId, { name: 'Första' })).body;
    const second = (await request('POST', base, adminId, { name: 'Andra' })).body;
    const item = (await request('POST', `${base}/${first.id}/items`, adminId, { text: 'Sak' })).body;
    db.exec(`
      DROP TRIGGER trip_list_activity_insert;
      DROP TRIGGER trip_list_activity_rename;
      DROP TRIGGER trip_list_activity_item_insert;
      DROP TRIGGER trip_list_activity_item_update;
      DROP TRIGGER trip_list_activity_item_delete;
      ALTER TABLE trip_lists DROP COLUMN activity_order;
    `);
    db.prepare('UPDATE trip_lists SET created_at = ? WHERE id = ?').run('2026-01-01 00:00:00', first.id);
    db.prepare('UPDATE trip_lists SET created_at = ? WHERE id = ?').run('2026-02-01 00:00:00', second.id);
    db.prepare('UPDATE trip_list_items SET created_at = ? WHERE id = ?').run('2026-03-01 00:00:00', item.id);
    initializeDatabase();
    const lists = (await request('GET', base, adminId)).body;
    expect(lists.map((list) => list.id)).toEqual([first.id, second.id]);
    expect(lists[0].items).toEqual([item]);
    initializeDatabase();
    expect((await request('GET', base, adminId)).body.map((list) => list.id)).toEqual([first.id, second.id]);
  });

  it('lets proposal participants use lists and places and preserves them after confirmation', async () => {
    const trip = await createProposal();
    await inviteMember(trip.id);
    const base = `/api/trips/${trip.id}`;
    const list = await request('POST', `${base}/lists`, memberId, { name: 'Att göra' });
    expect(list.status).toBe(201);
    const item = await request('POST', `${base}/lists/${list.body.id}/items`, memberId, { text: 'Boka' });
    expect(item.status).toBe(201);
    expect((await request('POST', `${base}/places/resolve`, memberId, { input: '59, 18' })).body)
      .toEqual({ lat: 59, lng: 18 });
    const place = await request('POST', `${base}/places`, memberId, { name: 'Resmål', lat: 59, lng: 18 });
    expect(place.status).toBe(201);
    expect((await request('GET', `${base}/lists`, adminId)).body[0].items[0].text).toBe('Boka');
    expect((await request('GET', `${base}/places`, adminId)).body[0].name).toBe('Resmål');
    expect((await request('GET', `${base}/lists`, outsiderId)).status).toBe(404);
    expect((await request('GET', `${base}/places`, outsiderId)).status).toBe(404);
    expect((await request('GET', `${base}/places/${place.body.id}/weather`, outsiderId)).status).toBe(404);
    expect((await request('POST', `${base}/archive`, adminId)).status).toBe(200);
    expect((await request('GET', `${base}/lists`, memberId)).status).toBe(200);
    expect((await request('GET', `${base}/places`, memberId)).status).toBe(200);
    expect((await request('POST', `${base}/lists`, memberId, { name: 'Nekad' })).status).toBe(409);
    expect((await request('POST', `${base}/places`, memberId, { name: 'Nekad', lat: 59, lng: 18 })).status).toBe(409);
    expect((await request('POST', `${base}/unarchive`, adminId)).status).toBe(200);

    expect((await request('POST', `${base}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId],
    })).status).toBe(200);
    expect((await request('GET', `${base}/lists`, adminId)).body[0].items[0].text).toBe('Boka');
    expect((await request('GET', `${base}/places`, adminId)).body[0].name).toBe('Resmål');
    expect((await request('GET', `${base}/lists`, memberId)).status).toBe(404);
    expect((await request('GET', `${base}/places`, memberId)).status).toBe(404);
    expect((await request('POST', `${base}/archive`, adminId)).status).toBe(200);
    expect((await request('GET', `${base}/lists`, adminId)).status).toBe(200);
    expect((await request('GET', `${base}/places`, adminId)).status).toBe(200);
    expect((await request('POST', `${base}/lists`, adminId, { name: 'Nekad' })).status).toBe(409);
    expect((await request('POST', `${base}/places`, adminId, { name: 'Nekad', lat: 59, lng: 18 })).status).toBe(409);
  });

  it('requires linked group membership for confirmed trip content', async () => {
    const trip = await createProposal();
    await inviteMember(trip.id);
    const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId, memberId],
    });
    const base = `/api/trips/${trip.id}`;
    db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(confirmed.body.group.id, memberId);
    expect((await request('GET', `${base}/lists`, memberId)).status).toBe(404);
    expect((await request('POST', `${base}/lists`, memberId, { name: 'Nekad' })).status).toBe(404);
    expect((await request('GET', `${base}/places`, memberId)).status).toBe(404);
    expect((await request('POST', `${base}/places`, memberId, { name: 'Nekad', lat: 59, lng: 18 })).status).toBe(404);
    expect((await request('GET', `${base}/places/1/weather`, memberId)).status).toBe(404);
    db.prepare("UPDATE groups SET archived_at = datetime('now') WHERE id = ?").run(confirmed.body.group.id);
    expect((await request('GET', `${base}/lists`, adminId)).status).toBe(200);
    expect((await request('GET', `${base}/places`, adminId)).status).toBe(200);
    expect((await request('POST', `${base}/lists`, adminId, { name: 'Nekad' })).status).toBe(409);
    expect((await request('POST', `${base}/places`, adminId, { name: 'Nekad', lat: 59, lng: 18 })).status).toBe(409);
  });

  it('lets confirmed trip members manage lists and records who checked each item', async () => {
    const trip = await createProposal();
    const base = `/api/trips/${trip.id}/lists`;
    expect((await request('GET', base, adminId)).body).toEqual([]);
    await inviteMember(trip.id);
    const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId, memberId],
    });
    expect(confirmed.status).toBe(200);
    expect((await request('POST', base, outsiderId, { name: 'Nekad' })).status).toBe(404);
    expect((await request('POST', base, adminId, { name: '  ' })).status).toBe(400);
    expect((await request('POST', base, adminId, { name: 'x'.repeat(65) })).status).toBe(400);
    const boundary = await request('POST', base, adminId, { name: 'x'.repeat(64) });
    expect(boundary.status).toBe(201);
    expect((await request('PATCH', `${base}/${boundary.body.id}`, adminId, { name: 'x'.repeat(65) })).status).toBe(400);
    expect((await request('PATCH', `${base}/${boundary.body.id}`, adminId, { name: 'y'.repeat(64) })).status).toBe(200);
    expect((await request('DELETE', `${base}/${boundary.body.id}`, adminId)).status).toBe(204);
    const list = await request('POST', base, memberId, { name: ' Att handla ' });
    expect(list.status).toBe(201);
    expect(list.body).toEqual({ id: expect.any(Number), name: 'Att handla', items: [] });
    const listPath = `${base}/${list.body.id}`;
    expect((await request('PATCH', listPath, memberId, { name: 'Inför' })).body.name).toBe('Inför');
    expect((await request('POST', `${listPath}/items`, memberId, { text: '' })).status).toBe(400);
    expect((await request('POST', `${listPath}/items`, memberId, { text: 'x'.repeat(65) })).status).toBe(400);
    const boundaryItem = await request('POST', `${listPath}/items`, memberId, { text: 'x'.repeat(64) });
    expect(boundaryItem.status).toBe(201);
    expect((await request('PATCH', `${listPath}/items/${boundaryItem.body.id}`, memberId, { text: 'x'.repeat(65) })).status).toBe(400);
    expect((await request('PATCH', `${listPath}/items/${boundaryItem.body.id}`, memberId, { text: 'y'.repeat(64) })).status).toBe(200);
    expect((await request('DELETE', `${listPath}/items/${boundaryItem.body.id}`, memberId)).status).toBe(204);
    const item = await request('POST', `${listPath}/items`, memberId, { text: ' Pasta 2 paket ' });
    expect(item.status).toBe(201);
    expect(item.body).toEqual({ id: expect.any(Number), text: 'Pasta 2 paket', checked: false, checked_by: null });
    const itemPath = `${listPath}/items/${item.body.id}`;
    expect((await request('PATCH', itemPath, memberId, { checked: true })).body.checked_by)
      .toEqual({ id: memberId, full_name: 'Erik Medlem' });
    expect((await request('PATCH', itemPath, adminId, { checked: true })).body.checked_by.id).toBe(memberId);
    expect((await request('PATCH', itemPath, adminId, { text: 'Pasta' })).body.checked_by.id).toBe(memberId);
    expect((await request('PATCH', itemPath, adminId, { checked: false })).body)
      .toEqual({ id: item.body.id, text: 'Pasta', checked: false, checked_by: null });
    expect((await request('PATCH', itemPath, adminId, { checked: true })).body.checked_by.id).toBe(adminId);
    expect((await request('PATCH', itemPath, memberId, { checked: 'true' })).status).toBe(400);
    expect((await request('PATCH', itemPath, memberId, {})).status).toBe(400);
    expect((await request('GET', base, memberId)).body).toEqual([{
      id: list.body.id, name: 'Inför', items: [{ id: item.body.id, text: 'Pasta', checked: true, checked_by: { id: adminId, full_name: 'Anna Admin' } }],
    }]);
    initializeDatabase();
    expect((await request('GET', base, memberId)).body[0].items).toHaveLength(1);
    expect((await request('DELETE', itemPath, memberId)).status).toBe(204);
    expect((await request('DELETE', listPath, memberId)).status).toBe(204);
    expect((await request('GET', base, adminId)).body).toEqual([]);
  });

  it('isolates trips and preserves read-only archived lists', async () => {
    const first = await createProposal();
    const second = await createProposal({ name: 'Annan resa' });
    for (const trip of [first, second]) {
      await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
        option_id: trip.date_options[0].id, participant_ids: [adminId],
      });
    }
    const base = `/api/trips/${first.id}/lists`;
    const list = (await request('POST', base, adminId, { name: 'Att ta med' })).body;
    const item = (await request('POST', `${base}/${list.id}/items`, adminId, { text: 'Rep' })).body;
    expect((await request('PATCH', `/api/trips/${second.id}/lists/${list.id}`, adminId, { name: 'Nekad' })).status).toBe(404);
    expect((await request('PATCH', `/api/trips/${second.id}/lists/${list.id}/items/${item.id}`, adminId, { checked: true })).status).toBe(404);
    expect((await request('POST', `/api/trips/${first.id}/archive`, adminId)).status).toBe(200);
    expect((await request('GET', base, adminId)).body[0].items[0].text).toBe('Rep');
    expect((await request('PATCH', `${base}/${list.id}/items/${item.id}`, adminId, { checked: true })).status).toBe(409);
    expect((await request('DELETE', `${base}/${list.id}`, adminId)).status).toBe(409);
  });

  it('retains the checked state when an account is deleted and removes items with their list', async () => {
    const trip = await createProposal();
    await inviteMember(trip.id);
    const confirmed = await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId, memberId],
    });
    const base = `/api/trips/${trip.id}/lists`;
    const list = (await request('POST', base, adminId, { name: 'Att ta med' })).body;
    const item = (await request('POST', `${base}/${list.id}/items`, adminId, { text: 'Rep' })).body;
    const itemPath = `${base}/${list.id}/items/${item.id}`;
    await request('PATCH', itemPath, memberId, { checked: true });
    db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(confirmed.body.group.id, memberId);
    expect((await request('GET', base, memberId)).status).toBe(404);
    expect((await request('PATCH', itemPath, memberId, { checked: false })).status).toBe(404);
    db.prepare('DELETE FROM users WHERE id = ?').run(memberId);
    expect((await request('GET', base, adminId)).body[0].items[0])
      .toEqual({ id: item.id, text: 'Rep', checked: true, checked_by: null });
    expect((await request('DELETE', `${base}/${list.id}`, adminId)).status).toBe(204);
    expect(db.prepare('SELECT COUNT(*) AS count FROM trip_list_items WHERE id = ?').get(item.id).count).toBe(0);
  });

  it('persists manual item order and rejects stale or incomplete orders', async () => {
    const trip = await createProposal();
    await inviteMember(trip.id);
    await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId, memberId],
    });
    const base = `/api/trips/${trip.id}/lists`;
    const list = (await request('POST', base, adminId, { name: 'Att handla' })).body;
    const itemsPath = `${base}/${list.id}/items`;
    const first = (await request('POST', itemsPath, adminId, { text: 'Mjölk' })).body;
    const second = (await request('POST', itemsPath, adminId, { text: 'Kaffe' })).body;
    const third = (await request('POST', itemsPath, adminId, { text: 'Bröd' })).body;
    expect((await request('PUT', `${itemsPath}/order`, memberId, { item_ids: [third.id, first.id, second.id] })).status).toBe(204);
    expect((await request('GET', base, adminId)).body[0].items.map((item) => item.id)).toEqual([third.id, first.id, second.id]);
    expect((await request('PUT', `${itemsPath}/order`, memberId, { item_ids: [third.id, first.id] })).status).toBe(409);
    expect((await request('PUT', `${itemsPath}/order`, memberId, { item_ids: [third.id, first.id, first.id] })).status).toBe(409);
    expect((await request('PUT', `${itemsPath}/order`, outsiderId, { item_ids: [third.id, first.id, second.id] })).status).toBe(404);
    const fourth = (await request('POST', itemsPath, memberId, { text: 'Ost' })).body;
    expect((await request('GET', base, adminId)).body[0].items.map((item) => item.id)).toEqual([third.id, first.id, second.id, fourth.id]);
    initializeDatabase();
    expect((await request('GET', base, adminId)).body[0].items.map((item) => item.id)).toEqual([third.id, first.id, second.id, fourth.id]);
  });

  it('moves completed items to the top and reactivated items to the bottom', async () => {
    const trip = await createProposal();
    await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId],
    });
    const base = `/api/trips/${trip.id}/lists`;
    const list = (await request('POST', base, adminId, { name: 'Att göra' })).body;
    const itemsPath = `${base}/${list.id}/items`;
    const first = (await request('POST', itemsPath, adminId, { text: 'Första' })).body;
    const second = (await request('POST', itemsPath, adminId, { text: 'Andra' })).body;
    const third = (await request('POST', itemsPath, adminId, { text: 'Tredje' })).body;
    const ids = async (checked) => (await request('GET', base, adminId)).body[0].items.filter((item) => item.checked === checked).map((item) => item.id);

    expect((await request('PATCH', `${itemsPath}/${first.id}`, adminId, { checked: true })).status).toBe(200);
    expect((await request('PATCH', `${itemsPath}/${third.id}`, adminId, { checked: true })).status).toBe(200);
    expect(await ids(true)).toEqual([third.id, first.id]);
    expect((await request('PATCH', `${itemsPath}/${first.id}`, adminId, { checked: false })).status).toBe(200);
    expect(await ids(false)).toEqual([second.id, first.id]);
    expect((await request('PATCH', `${itemsPath}/${third.id}`, adminId, { checked: false })).status).toBe(200);
    expect(await ids(false)).toEqual([second.id, first.id, third.id]);
    expect((await request('PATCH', `${itemsPath}/${second.id}`, adminId, { checked: false })).status).toBe(200);
    expect(await ids(false)).toEqual([second.id, first.id, third.id]);
    initializeDatabase();
    expect(await ids(false)).toEqual([second.id, first.id, third.id]);
  });

  it('upgrades existing list items without losing them', async () => {
    const trip = await createProposal();
    await request('POST', `/api/trips/${trip.id}/confirm`, adminId, {
      option_id: trip.date_options[0].id, participant_ids: [adminId],
    });
    const base = `/api/trips/${trip.id}/lists`;
    const list = (await request('POST', base, adminId, { name: 'Inför' })).body;
    const item = (await request('POST', `${base}/${list.id}/items`, adminId, { text: 'Boka' })).body;
    db.exec('ALTER TABLE trip_list_items DROP COLUMN sort');
    initializeDatabase();
    expect((await request('GET', base, adminId)).body[0].items[0]).toEqual(item);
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
