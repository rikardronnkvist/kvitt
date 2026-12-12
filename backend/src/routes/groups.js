import express from 'express';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import authMiddleware from '../middleware/auth.js';
import { getMembership, requireGroupMember } from '../middleware/group-membership.js';
import { db } from '../db/database.js';
import { calculateMemberBalances } from '../utils/balance.js';
import { toAvatarUrl } from '../utils/avatar.js';
import { assignRandomAvatarIcon } from '../utils/avatar-icons.js';
import { createUniqueSlug, slugifyGroupName } from '../utils/slug.js';
import { logActivity, resolveRequestIp } from '../utils/activity-log.js';
import { groupMembershipMessages } from '../i18n/sv-se.js';
import { DEFAULT_MILEAGE_RATE } from '../utils/mileage.js';
import { hasLinkedTrip, renameGroupAndLinkedTrip, unarchiveLinkedTrip } from '../utils/trip-group.js';

const router = express.Router();
router.use(authMiddleware);

const createGroupSchema = z.object({
  name: z.string().trim().min(1).max(100),
  theme_color: z.string().trim().optional(),
  mileage_rate: z.number().positive().max(1000).optional(),
  member_names: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
});

const updateGroupSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  theme_color: z.string().trim().nullable().optional(),
  mileage_rate: z.number().positive().max(1000).optional(),
});

const addMemberSchema = z.object({
  user_id: z.number().int().positive(),
});

const searchMembersSchema = z.object({
  query: z.string().trim().min(1).max(100),
});

function getGroupState(groupId) {
  return db.prepare('SELECT id, name, slug, theme_color, mileage_rate, created_by, archived_at FROM groups WHERE id = ?').get(groupId);
}

function ensureGroupWritable(groupId) {
  const group = getGroupState(groupId);
  if (!group) {
    return { ok: false, status: 404, error: 'Gruppen hittades inte.' };
  }
  if (group.archived_at) {
    return { ok: false, status: 409, error: 'Gruppen är arkiverad och skrivskyddad.' };
  }
  return { ok: true, group };
}

const requireMembership = requireGroupMember('id');

router.get('/', (req, res) => {
  const groups = db.prepare(`
    SELECT g.id, g.name, g.slug, g.theme_color, g.mileage_rate, g.created_at, g.archived_at,
           EXISTS(SELECT 1 FROM trips WHERE group_id = g.id) AS has_linked_trip,
           COUNT(gm2.user_id) AS member_count,
           COALESCE(
             (
               SELECT MAX(activity_at)
               FROM (
                 SELECT COALESCE(e.occurred_at, e.created_at) AS activity_at
                 FROM expenses e
                 WHERE e.group_id = g.id
                 UNION ALL
                 SELECT s.settled_at AS activity_at
                 FROM settlements s
                 WHERE s.group_id = g.id
               )
             ),
             g.created_at
           ) AS last_activity_at,
           (
             SELECT MAX(al.created_at)
             FROM activity_logs al
             WHERE al.group_id = g.id
               AND al.actor_user_id = ?
               AND (al.event_type LIKE 'expense.%' OR al.event_type LIKE 'settlement.%')
           ) AS last_used_by_me_at
    FROM groups g
    JOIN group_members gm ON gm.group_id = g.id
    LEFT JOIN group_members gm2 ON gm2.group_id = g.id
    WHERE gm.user_id = ?
    GROUP BY g.id
    ORDER BY
      CASE WHEN g.archived_at IS NULL THEN 0 ELSE 1 END ASC,
      last_activity_at DESC,
      g.created_at DESC
  `).all(req.user.id, req.user.id);

  const activeGroups = groups.filter((group) => group.archived_at === null);
  const mostRecentlyUsedGroup = activeGroups.reduce((latest, group) => {
    if (!group.last_used_by_me_at) {
      return latest;
    }
    if (!latest || group.last_used_by_me_at > latest.last_used_by_me_at) {
      return group;
    }
    return latest;
  }, null);
  const defaultGroupId = mostRecentlyUsedGroup?.id ?? activeGroups[0]?.id;

  return res.json(groups.map((group) => {
    const currentMember = calculateMemberBalances(group.id).find((member) => Number(member.id) === Number(req.user.id));

    return {
      ...group,
      has_linked_trip: Boolean(group.has_linked_trip),
      member_count: Number(group.member_count),
      current_user_balance: Number(currentMember?.balance || 0),
      is_default: group.id === defaultGroupId,
    };
  }));
});

router.post('/', (req, res) => {
  const parsed = createGroupSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Ogiltigt gruppnamn.', details: parsed.error.flatten() });
  }

  const ipAddress = resolveRequestIp(req);

  const tx = db.transaction(() => {
    const baseSlug = slugifyGroupName(parsed.data.name);
    const slug = createUniqueSlug(baseSlug, (candidate) => Boolean(db.prepare('SELECT 1 FROM groups WHERE slug = ?').get(candidate)));
    const result = db.prepare('INSERT INTO groups (name, theme_color, mileage_rate, created_by) VALUES (?, ?, ?, ?)').run(
      parsed.data.name,
      parsed.data.theme_color ?? null,
      parsed.data.mileage_rate ?? DEFAULT_MILEAGE_RATE,
      req.user.id,
    );
    db.prepare('UPDATE groups SET slug = ? WHERE id = ?').run(slug, result.lastInsertRowid);
    db.prepare('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)').run(result.lastInsertRowid, req.user.id);

    const groupId = Number(result.lastInsertRowid);
    logActivity({
      eventType: 'group.created',
      action: 'create',
      actorUserId: req.user.id,
      targetUserId: req.user.id,
      groupId,
      entityType: 'group',
      entityId: groupId,
      metadata: {
        name: parsed.data.name,
        slug,
        theme_color: parsed.data.theme_color ?? null,
        mileage_rate: parsed.data.mileage_rate ?? DEFAULT_MILEAGE_RATE,
      },
      ipAddress,
    });

    const usersByName = new Map();
    for (const user of db.prepare('SELECT id, full_name FROM users WHERE is_placeholder = 0 AND full_name IS NOT NULL').all()) {
      const normalizedName = String(user.full_name).trim().toLocaleLowerCase();
      if (!normalizedName) {
        continue;
      }
      const matches = usersByName.get(normalizedName) ?? [];
      matches.push(user);
      usersByName.set(normalizedName, matches);
    }

    for (const memberName of parsed.data.member_names ?? []) {
      const normalizedName = memberName.toLocaleLowerCase();
      const matches = usersByName.get(normalizedName) ?? [];
      if (matches.length === 1) {
        const user = matches[0];
        const membership = db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)').run(groupId, user.id);
        if (membership.changes > 0) {
          logActivity({
            eventType: 'group.member.added',
            action: 'add',
            actorUserId: req.user.id,
            targetUserId: Number(user.id),
            groupId,
            entityType: 'group_member',
            entityId: Number(user.id),
            metadata: { member_full_name: user.full_name },
            ipAddress,
          });
        }
        continue;
      }

      const userHandle = `placeholder-${randomUUID()}`;
      const placeholder = db.prepare(
        'INSERT INTO users (full_name, user_handle, is_placeholder) VALUES (?, ?, 1)',
      ).run(memberName, userHandle);
      const userId = Number(placeholder.lastInsertRowid);
      assignRandomAvatarIcon(db, userId);
      db.prepare('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)').run(groupId, userId);
      logActivity({
        eventType: 'group.member.placeholder_added',
        action: 'add',
        actorUserId: req.user.id,
        targetUserId: userId,
        groupId,
        entityType: 'group_member',
        entityId: userId,
        metadata: { display_name: memberName },
        ipAddress,
      });
    }

    return result.lastInsertRowid;
  });

  const groupId = tx();
  const group = db.prepare('SELECT id, name, slug, theme_color, mileage_rate, created_by, created_at, archived_at FROM groups WHERE id = ?').get(groupId);
  return res.status(201).json(group);
});

router.get('/:id', requireMembership, (req, res) => {
  const groupId = req.groupId;
  const group = db.prepare(`
    SELECT g.id, g.name, g.slug, g.theme_color, g.mileage_rate, g.created_by, g.created_at, g.archived_at,
           EXISTS(SELECT 1 FROM trips WHERE group_id = g.id) AS has_linked_trip,
           u.full_name AS created_by_full_name,
           COALESCE(
             (SELECT MAX(COALESCE(e.occurred_at, e.created_at)) FROM expenses e WHERE e.group_id = g.id),
             (SELECT MAX(s.settled_at) FROM settlements s WHERE s.group_id = g.id),
             g.created_at
           ) AS last_activity_at
    FROM groups g
    JOIN users u ON u.id = g.created_by
    WHERE g.id = ?
  `).get(groupId);

  if (!group) {
    return res.status(404).json({ error: 'Gruppen hittades inte.' });
  }

  const members = db.prepare(`
    SELECT u.id, u.full_name, u.phone, u.initials, u.avatar_path, u.avatar_version, u.avatar_icon, u.is_placeholder, gm.joined_at
    FROM group_members gm
    JOIN users u ON u.id = gm.user_id
    WHERE gm.group_id = ?
    ORDER BY COALESCE(NULLIF(TRIM(u.full_name), ''), CAST(u.id AS TEXT)) COLLATE NOCASE
  `).all(groupId);

  return res.json({
    ...group,
    has_linked_trip: Boolean(group.has_linked_trip),
    members: members.map((member) => {
      const {
        avatar_path: avatarPath,
        avatar_version: avatarVersion,
        avatar_icon: avatarIcon,
        ...rest
      } = member;
      return {
        ...rest,
        avatar_url: toAvatarUrl(avatarPath, avatarVersion, avatarIcon),
      };
    }),
  });
});

function groupActivity(req, res) {
  const { groupId } = req;
  const row = db.prepare(`
    SELECT COALESCE(
      (SELECT MAX(COALESCE(e.occurred_at, e.created_at)) FROM expenses e WHERE e.group_id = ?),
      (SELECT MAX(s.settled_at) FROM settlements s WHERE s.group_id = ?),
      (SELECT created_at FROM groups WHERE id = ?)
    ) AS last_activity_at,
    (SELECT theme_color FROM groups WHERE id = ?) AS theme_color,
    (SELECT name FROM groups WHERE id = ?) AS name,
    (SELECT slug FROM groups WHERE id = ?) AS slug,
    (SELECT archived_at FROM groups WHERE id = ?) AS archived_at
  `).get(groupId, groupId, groupId, groupId, groupId, groupId, groupId);
  return res.json(row);
}

router.get('/by-id/:id/activity', requireGroupMember('id', { idOnly: true }), groupActivity);
router.get('/:id/activity', requireMembership, groupActivity);

router.get('/:id/member-search', requireMembership, (req, res) => {
  const parsed = searchMembersSchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Ogiltig sökfråga.', details: parsed.error.flatten() });
  }

  const groupId = req.groupId;
  const searchTerm = parsed.data.query.toLowerCase();
  const pattern = `%${searchTerm}%`;
  const candidates = db.prepare(`
    SELECT u.id, u.full_name
    FROM users u
    WHERE u.id NOT IN (
      SELECT gm.user_id
      FROM group_members gm
      WHERE gm.group_id = ?
    )
      AND (
        LOWER(COALESCE(u.full_name, '')) LIKE ?
      )
    ORDER BY
      CASE
        WHEN LOWER(COALESCE(u.full_name, '')) = ? THEN 0
        WHEN LOWER(COALESCE(u.full_name, '')) LIKE ? THEN 1
        ELSE 2
      END,
      COALESCE(NULLIF(TRIM(u.full_name), ''), CAST(u.id AS TEXT)) COLLATE NOCASE
    LIMIT 10
  `).all(groupId, pattern, searchTerm, `${searchTerm}%`);

  return res.json(candidates);
});

router.post('/:id/members', requireMembership, (req, res) => {
  const parsed = addMemberSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Ogiltig användare.', details: parsed.error.flatten() });
  }

  const groupId = req.groupId;
  const ipAddress = resolveRequestIp(req);
  const writable = ensureGroupWritable(groupId);
  if (!writable.ok) {
    return res.status(writable.status).json({ error: writable.error });
  }
  const user = db.prepare('SELECT id, full_name FROM users WHERE id = ?').get(parsed.data.user_id);
  if (!user) {
    return res.status(404).json({ error: 'Användaren hittades inte.' });
  }

  const existingMembership = getMembership(groupId, user.id);
  if (existingMembership) {
    return res.status(409).json({ error: 'Användaren är redan medlem i gruppen.' });
  }

  db.prepare('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)').run(groupId, user.id);

  logActivity({
    eventType: 'group.member.added',
    action: 'add',
    actorUserId: req.user.id,
    targetUserId: user.id,
    groupId,
    entityType: 'group_member',
    entityId: user.id,
    metadata: {
      member_full_name: user.full_name,
    },
    ipAddress,
  });

  return res.status(201).json(user);
});

function findMemberRemovalError(group, userId, messages) {
  if (Number(group.created_by) === Number(userId)) {
    return { status: 400, error: messages.owner };
  }

  if (!getMembership(group.id, userId)) {
    return { status: 404, error: groupMembershipMessages.membershipNotFound };
  }

  const memberCount = db.prepare('SELECT COUNT(*) AS count FROM group_members WHERE group_id = ?').get(group.id);
  if (Number(memberCount.count) <= 1) {
    return { status: 400, error: messages.lastMember };
  }

  const member = calculateMemberBalances(group.id).find((entry) => Number(entry.id) === Number(userId));
  if (Number(member?.balance) !== 0) {
    return { status: 400, error: messages.balance };
  }

  return null;
}

function removeMembership({ groupId, userId, actorUserId, eventType, ipAddress }) {
  db.transaction(() => {
    db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(groupId, userId);

    logActivity({
      eventType,
      action: 'remove',
      actorUserId,
      targetUserId: userId,
      groupId,
      entityType: 'group_member',
      entityId: userId,
      ipAddress,
    });
  })();
}

router.delete('/:id/members/:userId', requireMembership, (req, res) => {
  const groupId = req.groupId;
  const userId = Number(req.params.userId);
  const ipAddress = resolveRequestIp(req);
  const writable = ensureGroupWritable(groupId);
  if (!writable.ok) {
    return res.status(writable.status).json({ error: writable.error });
  }
  if (Number(writable.group.created_by) !== Number(req.user.id)) {
    return res.status(403).json({ error: groupMembershipMessages.onlyOwnerCanRemoveMembers });
  }

  const removalError = findMemberRemovalError(writable.group, userId, {
    owner: groupMembershipMessages.ownerCannotBeRemoved,
    lastMember: groupMembershipMessages.lastMemberCannotBeRemoved,
    balance: groupMembershipMessages.memberBalanceNotZero,
  });
  if (removalError) {
    return res.status(removalError.status).json({ error: removalError.error });
  }

  removeMembership({
    groupId,
    userId,
    actorUserId: req.user.id,
    eventType: 'group.member.removed',
    ipAddress,
  });

  return res.status(204).send();
});

router.post('/:id/leave', requireMembership, (req, res) => {
  const groupId = req.groupId;
  const userId = Number(req.user.id);
  const ipAddress = resolveRequestIp(req);
  const writable = ensureGroupWritable(groupId);
  if (!writable.ok) {
    return res.status(writable.status).json({ error: writable.error });
  }

  const removalError = findMemberRemovalError(writable.group, userId, {
    owner: groupMembershipMessages.ownerCannotLeave,
    lastMember: groupMembershipMessages.lastMemberCannotLeave,
    balance: groupMembershipMessages.ownBalanceNotZero,
  });
  if (removalError) {
    return res.status(removalError.status).json({ error: removalError.error });
  }

  removeMembership({
    groupId,
    userId,
    actorUserId: userId,
    eventType: 'group.member.left',
    ipAddress,
  });

  return res.status(204).send();
});

router.patch('/:id', requireMembership, (req, res) => {
  const parsed = updateGroupSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Ogiltig data.', details: parsed.error.flatten() });
  }

  const groupId = req.groupId;
  const writable = ensureGroupWritable(groupId);
  if (!writable.ok) {
    return res.status(writable.status).json({ error: writable.error });
  }
  const { name, theme_color, mileage_rate } = parsed.data;
  if (theme_color !== undefined && Number(writable.group.created_by) !== Number(req.user.id)) {
    return res.status(403).json({ error: groupMembershipMessages.onlyOwnerCanChangeTheme });
  }
  const ipAddress = resolveRequestIp(req);
  const before = {
    name: writable.group.name,
    slug: writable.group.slug,
    theme_color: writable.group.theme_color,
    mileage_rate: writable.group.mileage_rate,
  };

  if (name !== undefined) {
    if (Number(writable.group.created_by) !== Number(req.user.id)) {
      return res.status(403).json({ error: 'Endast gruppens skapare kan byta gruppnamn.' });
    }
    if (name !== writable.group.name) {
      renameGroupAndLinkedTrip(groupId, name);
    } else {
      db.prepare('UPDATE groups SET name = ? WHERE id = ?').run(name, groupId);
    }
  }
  if (theme_color !== undefined) {
    db.prepare('UPDATE groups SET theme_color = ? WHERE id = ?').run(theme_color, groupId);
  }
  if (mileage_rate !== undefined) {
    db.prepare('UPDATE groups SET mileage_rate = ? WHERE id = ?').run(mileage_rate, groupId);
  }

  const group = db.prepare('SELECT id, name, slug, theme_color, mileage_rate, created_by, created_at, archived_at FROM groups WHERE id = ?').get(groupId);

  logActivity({
    eventType: 'group.updated',
    action: 'update',
    actorUserId: req.user.id,
    groupId,
    entityType: 'group',
    entityId: groupId,
    metadata: {
      before,
      after: {
        name: group.name,
        slug: group.slug,
        theme_color: group.theme_color,
        mileage_rate: group.mileage_rate,
      },
    },
    ipAddress,
  });

  return res.json(group);
});

router.post('/:id/archive', requireMembership, (req, res) => {
  const groupId = req.groupId;
  const ipAddress = resolveRequestIp(req);
  const group = getGroupState(groupId);
  if (!group) {
    return res.status(404).json({ error: 'Gruppen hittades inte.' });
  }
  if (Number(group.created_by) !== Number(req.user.id)) {
    return res.status(403).json({ error: 'Endast gruppens skapare kan arkivera gruppen.' });
  }
  if (hasLinkedTrip(groupId)) {
    return res.status(409).json({ error: groupMembershipMessages.tripGroupCannotBeArchived });
  }
  const memberBalances = calculateMemberBalances(groupId);
  const hasOpenBalances = memberBalances.some((member) => Number(member.balance) !== 0);
  if (hasOpenBalances) {
    return res.status(409).json({ error: 'Gruppen kan bara arkiveras när allas balans är 0.' });
  }
  if (!group.archived_at) {
    db.prepare("UPDATE groups SET archived_at = datetime('now', 'localtime') WHERE id = ?").run(groupId);
    logActivity({
      eventType: 'group.archived',
      action: 'archive',
      actorUserId: req.user.id,
      groupId,
      entityType: 'group',
      entityId: groupId,
      ipAddress,
    });
  }

  const archivedGroup = db.prepare('SELECT id, name, slug, theme_color, mileage_rate, created_by, created_at, archived_at FROM groups WHERE id = ?').get(groupId);
  return res.json(archivedGroup);
});

router.post('/:id/unarchive', requireMembership, (req, res) => {
  const groupId = req.groupId;
  const ipAddress = resolveRequestIp(req);
  const group = getGroupState(groupId);
  if (!group) {
    return res.status(404).json({ error: 'Gruppen hittades inte.' });
  }
  if (Number(group.created_by) !== Number(req.user.id)) {
    return res.status(403).json({ error: 'Endast gruppens skapare kan återaktivera gruppen.' });
  }
  if (group.archived_at) {
    db.transaction(() => {
      db.prepare('UPDATE groups SET archived_at = NULL WHERE id = ?').run(groupId);
      unarchiveLinkedTrip(groupId, req.user.id, ipAddress);
      logActivity({
        eventType: 'group.unarchived',
        action: 'unarchive',
        actorUserId: req.user.id,
        groupId,
        entityType: 'group',
        entityId: groupId,
        ipAddress,
      });
    })();
  }

  const unarchivedGroup = db.prepare('SELECT id, name, slug, theme_color, mileage_rate, created_by, created_at, archived_at FROM groups WHERE id = ?').get(groupId);
  return res.json(unarchivedGroup);
});

router.delete('/:id', requireMembership, (req, res) => {
  const groupId = req.groupId;
  const ipAddress = resolveRequestIp(req);
  const group = getGroupState(groupId);
  if (!group) {
    return res.status(404).json({ error: 'Gruppen hittades inte.' });
  }
  if (Number(group.created_by) !== Number(req.user.id)) {
    return res.status(403).json({ error: 'Endast gruppens skapare kan radera gruppen.' });
  }

  const tx = db.transaction(() => {
    logActivity({
      eventType: 'group.deleted',
      action: 'delete',
      actorUserId: req.user.id,
      groupId,
      entityType: 'group',
      entityId: groupId,
      metadata: {
        name: group.name,
        slug: group.slug,
      },
      ipAddress,
    });
    db.prepare('DELETE FROM groups WHERE id = ?').run(groupId);
  });

  tx();
  return res.status(204).end();
});

const addPlaceholderSchema = z.object({
  display_name: z.string().trim().min(1).max(100),
});

// Add a placeholder (non-registered) member by name — only group creator
router.post('/:id/members/placeholder', requireMembership, (req, res) => {
  const parsed = addPlaceholderSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Ogiltigt namn.', details: parsed.error.flatten() });
  }

  const groupId = req.groupId;
  const ipAddress = resolveRequestIp(req);
  const group = getGroupState(groupId);
  if (Number(group.created_by) !== Number(req.user.id)) {
    return res.status(403).json({ error: 'Endast gruppens skapare kan lägga till platshållare.' });
  }
  const writable = ensureGroupWritable(groupId);
  if (!writable.ok) {
    return res.status(writable.status).json({ error: writable.error });
  }

  const tx = db.transaction(() => {
    const userHandle = `placeholder-${randomUUID()}`;
    const result = db.prepare(
      'INSERT INTO users (full_name, user_handle, is_placeholder) VALUES (?, ?, 1)',
    ).run(parsed.data.display_name, userHandle);
    const userId = result.lastInsertRowid;
    assignRandomAvatarIcon(db, userId);
    db.prepare('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)').run(groupId, userId);
    logActivity({
      eventType: 'group.member.placeholder_added',
      action: 'add',
      actorUserId: req.user.id,
      targetUserId: Number(userId),
      groupId,
      entityType: 'group_member',
      entityId: Number(userId),
      metadata: {
        display_name: parsed.data.display_name,
      },
      ipAddress,
    });
    return db.prepare('SELECT id, full_name, is_placeholder FROM users WHERE id = ?').get(userId);
  });

  const member = tx();
  return res.status(201).json(member);
});

// Create or replace invite link for a group (30-day expiry) — only group creator
router.post('/:id/invite', requireMembership, (req, res) => {
  const groupId = req.groupId;
  const ipAddress = resolveRequestIp(req);
  const group = getGroupState(groupId);
  if (Number(group.created_by) !== Number(req.user.id)) {
    return res.status(403).json({ error: 'Endast gruppens skapare kan skapa inbjudningslänkar.' });
  }

  const token = randomUUID();
  db.prepare(`
    INSERT INTO group_invites (group_id, token, created_by, expires_at)
    VALUES (?, ?, ?, datetime('now', '+30 days'))
    ON CONFLICT DO NOTHING
  `).run(groupId, token, req.user.id);
  // Replace any existing invite for this group
  db.prepare('DELETE FROM group_invites WHERE group_id = ? AND token != ?').run(groupId, token);

  const invite = db.prepare('SELECT token, expires_at FROM group_invites WHERE group_id = ?').get(groupId);

  logActivity({
    eventType: 'group.invite.created',
    action: 'create',
    actorUserId: req.user.id,
    groupId,
    entityType: 'group_invite',
    metadata: {
      expires_at: invite?.expires_at || null,
    },
    ipAddress,
  });

  return res.status(201).json(invite);
});

// Get current invite link — only group creator
router.get('/:id/invite', requireMembership, (req, res) => {
  const groupId = req.groupId;
  const group = getGroupState(groupId);
  if (Number(group.created_by) !== Number(req.user.id)) {
    return res.status(403).json({ error: 'Endast gruppens skapare kan se inbjudningslänkar.' });
  }

  const invite = db.prepare('SELECT token, expires_at FROM group_invites WHERE group_id = ?').get(groupId);
  if (!invite) {
    return res.status(404).json({ error: 'Ingen aktiv inbjudningslänk.' });
  }
  return res.json(invite);
});

// Revoke invite link — only group creator
router.delete('/:id/invite', requireMembership, (req, res) => {
  const groupId = req.groupId;
  const ipAddress = resolveRequestIp(req);
  const group = getGroupState(groupId);
  if (Number(group.created_by) !== Number(req.user.id)) {
    return res.status(403).json({ error: 'Endast gruppens skapare kan återkalla inbjudningslänkar.' });
  }

  db.prepare('DELETE FROM group_invites WHERE group_id = ?').run(groupId);

  logActivity({
    eventType: 'group.invite.revoked',
    action: 'delete',
    actorUserId: req.user.id,
    groupId,
    entityType: 'group_invite',
    ipAddress,
  });

  return res.status(204).send();
});

export default router;
