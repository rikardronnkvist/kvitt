import fs from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const databasePath = `./data/avatar-icons-tests-${process.pid}.db`;
process.env.DB_PATH = databasePath;

const { db, initializeDatabase } = await import('../../db/database.js');
const {
  AVATAR_ICON_IDS,
  assignRandomAvatarIcon,
  avatarIconDirectory,
  backfillMissingAvatarIcons,
  getUsedAvatarIcons,
  pickRandomAvatarIcon,
  toAvatarIconUrl,
} = await import('../avatar-icons.js');
const { toAvatarUrl } = await import('../avatar.js');

function insertUser(id, { avatarPath = null, avatarIcon = null } = {}) {
  db.prepare(`
    INSERT INTO users (id, full_name, user_handle, avatar_path, avatar_icon)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, `User ${id}`, `avatar-icon-test-${id}`, avatarPath, avatarIcon);
}

beforeAll(() => {
  initializeDatabase();
});

beforeEach(() => {
  db.prepare("DELETE FROM users WHERE user_handle LIKE 'avatar-icon-test-%'").run();
});

afterAll(() => {
  db.close();
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(`${databasePath}${suffix}`, { force: true });
  }
});

describe('avatar icon assets', () => {
  it('has an svg file for every icon id', () => {
    expect(AVATAR_ICON_IDS).toHaveLength(25);
    for (const iconId of AVATAR_ICON_IDS) {
      expect(fs.existsSync(`${avatarIconDirectory}/${iconId}.svg`)).toBe(true);
    }
  });
});

describe('pickRandomAvatarIcon', () => {
  it('only picks unused icons while less than 90% are used', () => {
    const used = AVATAR_ICON_IDS.slice(0, 22);
    const unused = AVATAR_ICON_IDS.slice(22);
    for (let i = 0; i < 50; i += 1) {
      expect(unused).toContain(pickRandomAvatarIcon(used));
    }
    expect(pickRandomAvatarIcon(used, () => 0)).toBe(unused[0]);
    expect(pickRandomAvatarIcon(used, () => 0.9999)).toBe(unused[unused.length - 1]);
  });

  it('picks among all icons once at least 90% are used', () => {
    const used = AVATAR_ICON_IDS.slice(0, 23);
    expect(pickRandomAvatarIcon(used, () => 0)).toBe(AVATAR_ICON_IDS[0]);
    expect(pickRandomAvatarIcon(used, () => 0.9999)).toBe(AVATAR_ICON_IDS[24]);
  });

  it('ignores unknown icon ids', () => {
    expect(AVATAR_ICON_IDS).toContain(pickRandomAvatarIcon(['nope', null]));
  });
});

describe('icon assignment', () => {
  it('does not count icons hidden behind an uploaded avatar as used', () => {
    insertUser(97001, { avatarIcon: 'topp' });
    insertUser(97002, { avatarIcon: 'talt', avatarPath: 'user-97002-a.png' });
    const used = getUsedAvatarIcons(db);
    expect(used).toContain('topp');
    expect(used).not.toContain('talt');
    expect(getUsedAvatarIcons(db, { excludeUserId: 97001 })).not.toContain('topp');
  });

  it('assigns unique icons when backfilling users without an icon', () => {
    db.prepare('UPDATE users SET avatar_icon = NULL').run();
    db.prepare("UPDATE users SET avatar_path = 'x.png' WHERE user_handle NOT LIKE 'avatar-icon-test-%'").run();
    for (let id = 97100; id < 97110; id += 1) {
      insertUser(id);
    }
    insertUser(97200, { avatarPath: 'user-97200-a.png' });

    expect(backfillMissingAvatarIcons(db)).toBe(10);
    const icons = db.prepare("SELECT avatar_icon FROM users WHERE id BETWEEN 97100 AND 97109").all().map((row) => row.avatar_icon);
    expect(new Set(icons).size).toBe(10);
    expect(db.prepare('SELECT avatar_icon FROM users WHERE id = 97200').get().avatar_icon).toBeNull();
    expect(backfillMissingAvatarIcons(db)).toBe(0);
  });

  it('reuses icons once almost all are taken', () => {
    db.prepare('UPDATE users SET avatar_icon = NULL').run();
    db.prepare("UPDATE users SET avatar_path = 'x.png' WHERE user_handle NOT LIKE 'avatar-icon-test-%'").run();
    for (let id = 97300; id < 97340; id += 1) {
      insertUser(id);
      expect(AVATAR_ICON_IDS).toContain(assignRandomAvatarIcon(db, id));
    }
    expect(getUsedAvatarIcons(db).length).toBeGreaterThanOrEqual(23);
  });
});

describe('toAvatarUrl', () => {
  it('prefers the uploaded avatar and falls back to the icon', () => {
    expect(toAvatarUrl('user-1-a.png', 2, 'topp')).toBe('/uploads/avatars/user-1-a.png?v=2');
    expect(toAvatarUrl(null, 0, 'topp')).toBe(toAvatarIconUrl('topp'));
    expect(toAvatarUrl(null, 0, 'okand')).toBeNull();
    expect(toAvatarUrl(null, 0, null)).toBeNull();
  });
});
