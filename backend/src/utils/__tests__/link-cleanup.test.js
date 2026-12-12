import fs from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const databasePath = `./data/link-cleanup-tests-${process.pid}.db`;
process.env.DB_PATH = databasePath;

const { db, initializeDatabase } = await import('../../db/database.js');
const { cleanupInvalidLinks, startLinkCleanup } = await import('../link-cleanup.js');

let timer;

beforeAll(() => {
  initializeDatabase();
  db.exec(`
    INSERT INTO users (id, full_name, user_handle) VALUES (99001, 'Cleanup user', 'cleanup-user');
    INSERT INTO groups (id, name, slug, created_by) VALUES (99001, 'Cleanup group', 'cleanup-group', 99001);
    INSERT INTO trips (id, name, slug, created_by) VALUES (99001, 'Cleanup trip', 'cleanup-trip', 99001);
  `);
});

beforeEach(() => {
  db.exec('DELETE FROM group_invites; DELETE FROM trip_invites; DELETE FROM user_recovery_tokens;');
});

afterEach(() => {
  clearInterval(timer);
  timer = undefined;
  db.exec('DROP TRIGGER IF EXISTS fail_link_cleanup');
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(() => {
  db.close();
  for (const suffix of ['', '-shm', '-wal']) fs.rmSync(`${databasePath}${suffix}`, { force: true });
});

function insertLinks(token, expiresAt, usedAt = null) {
  db.prepare('INSERT INTO group_invites (group_id, token, created_by, expires_at) VALUES (99001, ?, 99001, ?)')
    .run(token, expiresAt);
  db.prepare('INSERT INTO trip_invites (trip_id, token, created_by, expires_at) VALUES (99001, ?, 99001, ?)')
    .run(token, expiresAt);
  db.prepare('INSERT INTO user_recovery_tokens (user_id, token, expires_at, used_at) VALUES (99001, ?, ?, ?)')
    .run(token, expiresAt, usedAt);
}

describe('invalid link cleanup', () => {
  it('removes expired, boundary and malformed expiry dates, plus used recovery links', () => {
    insertLinks('expired', '2000-01-01T00:00:00.000Z');
    insertLinks('boundary', db.prepare("SELECT datetime('now') AS now").get().now);
    insertLinks('malformed', 'not-a-date');
    insertLinks('valid-iso', '2999-01-01T00:00:00.000Z');
    insertLinks('valid-sqlite', '2999-01-01 00:00:00');
    insertLinks('used-recovery', '2999-01-01T00:00:00.000Z', '2000-01-01 00:00:00');

    expect(cleanupInvalidLinks()).toEqual({ groupInvites: 3, tripInvites: 3, recoveryLinks: 4 });
    expect(db.prepare('SELECT token FROM group_invites ORDER BY token').all()).toEqual([
      { token: 'used-recovery' }, { token: 'valid-iso' }, { token: 'valid-sqlite' },
    ]);
    expect(db.prepare('SELECT token FROM trip_invites ORDER BY token').all()).toEqual([
      { token: 'used-recovery' }, { token: 'valid-iso' }, { token: 'valid-sqlite' },
    ]);
    expect(db.prepare('SELECT token FROM user_recovery_tokens ORDER BY token').all()).toEqual([
      { token: 'valid-iso' }, { token: 'valid-sqlite' },
    ]);
    expect(cleanupInvalidLinks()).toEqual({ groupInvites: 0, tripInvites: 0, recoveryLinks: 0 });
    expect(db.prepare('SELECT id FROM groups WHERE id = 99001').get()).toBeDefined();
    expect(db.prepare('SELECT id FROM users WHERE id = 99001').get()).toBeDefined();
  });

  it('preserves unexpired trip invitations even when the trip is archived or confirmed', () => {
    db.exec(`
      INSERT INTO trips (id, name, slug, archived_at) VALUES (99002, 'Archived', 'cleanup-archived', CURRENT_TIMESTAMP);
      INSERT INTO trips (id, name, slug, status) VALUES (99003, 'Confirmed', 'cleanup-confirmed', 'confirmed');
      INSERT INTO trip_invites (trip_id, token, expires_at) VALUES (99002, 'archived-trip', '2999-01-01 00:00:00');
      INSERT INTO trip_invites (trip_id, token, expires_at) VALUES (99003, 'confirmed-trip', '2999-01-01 00:00:00');
    `);
    expect(cleanupInvalidLinks().tripInvites).toBe(0);
    expect(db.prepare('SELECT token FROM trip_invites ORDER BY token').all()).toEqual([
      { token: 'archived-trip' }, { token: 'confirmed-trip' },
    ]);
  });

  it('runs at startup and hourly, logging only removal counts', () => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    insertLinks('startup-expired', '2000-01-01 00:00:00');
    timer = startLinkCleanup();
    expect(log).toHaveBeenCalledWith('Invalid links removed', { groupInvites: 1, tripInvites: 1, recoveryLinks: 1 });
    insertLinks('hourly-expired', '2000-01-01 00:00:00');
    vi.advanceTimersByTime(60 * 60 * 1000 - 1);
    expect(db.prepare('SELECT token FROM group_invites').all()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(db.prepare('SELECT token FROM group_invites').all()).toEqual([]);
    expect(log).toHaveBeenCalledTimes(2);
  });

  it('rolls back failed runs, logs failures and retries at the next interval', () => {
    vi.useFakeTimers();
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    insertLinks('retry-expired', '2000-01-01 00:00:00');
    db.exec(`
      CREATE TEMP TRIGGER fail_link_cleanup BEFORE DELETE ON trip_invites
      BEGIN SELECT RAISE(ABORT, 'Test cleanup failure'); END;
    `);
    timer = startLinkCleanup();
    expect(logError).toHaveBeenCalledWith('Invalid link cleanup failed', expect.objectContaining({ message: 'Test cleanup failure' }));
    expect(db.prepare('SELECT token FROM group_invites').all()).toEqual([{ token: 'retry-expired' }]);
    db.exec('DROP TRIGGER fail_link_cleanup');
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(db.prepare('SELECT token FROM group_invites').all()).toEqual([]);
    expect(logError).toHaveBeenCalledTimes(1);
  });
});
