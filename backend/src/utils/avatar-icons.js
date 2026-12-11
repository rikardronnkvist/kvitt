import { fileURLToPath } from 'node:url';

export const AVATAR_ICON_BASE_URL = '/uploads/avatar-icons';

export const AVATAR_ICON_IDS = Object.freeze([
  'karbin', 'kamkil', 'kil', 'isyxa', 'hjalm',
  'kalkpase', 'rep', 'slinga', 'pannlampa', 'talt',
  'topp', 'block', 'kasa', 'kompass', 'gran',
  'stenrose', 'ryggsack', 'kanga', 'natt', 'lagereld',
  'toppflagga', 'snoflinga', 'karta', 'bult', 'sol',
]);

// When this share of icons is in use, fall back to picking among all icons.
export const AVATAR_ICON_REUSE_THRESHOLD = 0.9;

export const avatarIconDirectory = fileURLToPath(new URL('../assets/avatar-icons', import.meta.url));

const AVATAR_ICON_SET = new Set(AVATAR_ICON_IDS);

export function isValidAvatarIcon(iconId) {
  return typeof iconId === 'string' && AVATAR_ICON_SET.has(iconId);
}

export function toAvatarIconUrl(iconId) {
  return isValidAvatarIcon(iconId) ? `${AVATAR_ICON_BASE_URL}/${iconId}.svg` : null;
}

/**
 * Picks a random icon, preferring icons nobody uses.
 * Once at least 90% of the icons are in use, any icon may be picked.
 */
export function pickRandomAvatarIcon(usedIcons = [], random = Math.random) {
  const used = new Set([...usedIcons].filter(isValidAvatarIcon));
  const usedShare = used.size / AVATAR_ICON_IDS.length;
  const candidates = usedShare >= AVATAR_ICON_REUSE_THRESHOLD
    ? AVATAR_ICON_IDS
    : AVATAR_ICON_IDS.filter((iconId) => !used.has(iconId));
  const index = Math.min(candidates.length - 1, Math.floor(random() * candidates.length));
  return candidates[index];
}

/** Icons currently shown for some user, i.e. users without an uploaded avatar. */
export function getUsedAvatarIcons(db, { excludeUserId = null } = {}) {
  const rows = db.prepare(`
    SELECT DISTINCT avatar_icon FROM users
    WHERE avatar_icon IS NOT NULL
      AND (avatar_path IS NULL OR TRIM(avatar_path) = '')
      AND (? IS NULL OR id != ?)
  `).all(excludeUserId, excludeUserId);
  return rows.map((row) => row.avatar_icon).filter(isValidAvatarIcon);
}

export function assignRandomAvatarIcon(db, userId) {
  const iconId = pickRandomAvatarIcon(getUsedAvatarIcons(db));
  db.prepare('UPDATE users SET avatar_icon = ? WHERE id = ?').run(iconId, userId);
  return iconId;
}

/** Gives every user without an uploaded avatar and without a valid icon a random icon. */
export function backfillMissingAvatarIcons(db) {
  const placeholders = AVATAR_ICON_IDS.map(() => '?').join(', ');
  const users = db.prepare(`
    SELECT id FROM users
    WHERE (avatar_path IS NULL OR TRIM(avatar_path) = '')
      AND (avatar_icon IS NULL OR avatar_icon NOT IN (${placeholders}))
    ORDER BY id ASC
  `).all(...AVATAR_ICON_IDS);

  const assignAll = db.transaction(() => {
    for (const user of users) {
      assignRandomAvatarIcon(db, user.id);
    }
  });
  assignAll();
  return users.length;
}
