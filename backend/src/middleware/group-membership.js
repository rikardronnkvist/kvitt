import { db } from '../db/database.js';
import { groupMembershipMessages } from '../i18n/sv-se.js';

export function getMembership(groupId, userId) {
  return db.prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?').get(groupId, userId);
}

function resolveGroupId(identifier) {
  if (!identifier) return null;
  const bySlug = db.prepare('SELECT id FROM groups WHERE slug = ?').get(identifier);
  if (bySlug) return Number(bySlug.id);
  if (/^\d+$/.test(String(identifier))) {
    const byId = db.prepare('SELECT id FROM groups WHERE id = ?').get(Number(identifier));
    return byId ? Number(byId.id) : null;
  }
  return null;
}

export function requireGroupMember(groupIdParam, { idOnly = false } = {}) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: groupMembershipMessages.authenticationRequired });
    }
    const identifier = req.params[groupIdParam];
    const groupId = idOnly
      ? (/^\d+$/u.test(String(identifier)) ? db.prepare('SELECT id FROM groups WHERE id = ?').get(Number(identifier))?.id : null)
      : resolveGroupId(identifier);
    if (!groupId) {
      return res.status(404).json({ error: groupMembershipMessages.groupNotFound });
    }
    if (!getMembership(groupId, req.user.id)) {
      return res.status(403).json({ error: groupMembershipMessages.noGroupAccess });
    }
    req.groupId = groupId;
    return next();
  };
}
