import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import authMiddleware from '../middleware/auth.js';
import { db } from '../db/database.js';
import { toAvatarUrl } from '../utils/avatar.js';
import { logActivity, resolveRequestIp } from '../utils/activity-log.js';
import { DEFAULT_MILEAGE_RATE } from '../utils/mileage.js';
import { calculateMemberBalances } from '../utils/balance.js';
import { getFrontendPublicOrigin, getTrippPublicOrigin } from '../utils/public-origin.js';
import { tripMessages } from '../i18n/sv-se.js';
import { renameGroupAndLinkedTrip, uniqueTripSlug } from '../utils/trip-group.js';
import { getWeatherForecast, getOpenMeteoWeather, WeatherUnavailableError } from '../services/weather.js';
import { PlaceResolutionError, resolvePlace } from '../services/place-resolver.js';

const router = express.Router();
const tripRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: tripMessages.rateLimited },
});
router.use(tripRateLimit);
router.use(authMiddleware);

const TRIP_INVITE_TTL_DAYS = 30;
const MAX_DATE_OPTIONS = 12;
const MAX_TRIP_DAYS = 60;
// Match the group palette order so a default trip color survives confirmation.
const GROUP_THEME_IDS = [
  'fjord-teal', 'slate-blue', 'moss-green', 'clay-rust', 'dusty-rose',
  'aubergine', 'mustard-gold', 'storm-gray', 'petrol-blue', 'terracotta',
];

function isValidIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function daysBetween(start, end) {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);
}

const isoDate = z.string().trim().refine(isValidIsoDate);
const optionalText = (max) => z.string().trim().max(max).optional().nullable()
  .transform((value) => (value ? value : null));
const optionalMarkdown = (max) => z.string().max(max).optional().nullable()
  .transform((value) => (value === undefined ? undefined : value?.trim() ? value : null));

const dateRange = z.object({
  start_date: isoDate,
  end_date: isoDate,
  note: optionalText(80),
}).refine((range) => range.end_date >= range.start_date && daysBetween(range.start_date, range.end_date) <= MAX_TRIP_DAYS, {
  message: tripMessages.invalidDateRange,
});

const answerSchema = z.enum(['yes', 'maybe', 'no']);

const createTripSchema = z.object({
  name: z.string().trim().min(1).max(80),
  area: optionalText(120),
  description: optionalMarkdown(1000),
  date_options: z.array(dateRange).min(1).max(MAX_DATE_OPTIONS),
});

const updateTripSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  area: optionalText(120),
  description: optionalMarkdown(1000),
  theme_color: z.string().trim().max(50).nullable().optional(),
});

const interestSchema = z.object({ interest: answerSchema.nullable() });
const voteSchema = z.object({ answer: answerSchema.nullable() });
const roleSchema = z.object({ role: z.enum(['admin', 'member']) });
const placeUrlSchema = z.string().trim().url().refine((value) => /^https:\/\//iu.test(value)).nullable().optional();
const placeSchema = z.object({
  name: z.string().trim().min(1).max(80),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  show_weather: z.boolean().optional(),
  is_main: z.boolean().optional(),
  url: placeUrlSchema,
  notes: optionalMarkdown(500),
  sort: z.number().int().optional(),
});
const updatePlaceSchema = placeSchema.partial();
const placeOrderSchema = z.object({ place_ids: z.array(z.number().int().positive()).min(1) });
const listSchema = z.object({ name: z.string().trim().min(1).max(64) }).strict();
const listItemSchema = z.object({ text: z.string().trim().min(1).max(64) }).strict();
const listItemOrderSchema = z.object({ item_ids: z.array(z.number().int().positive()).min(1) }).strict();
const updateListItemSchema = listItemSchema.partial().extend({ checked: z.boolean().optional() })
  .refine((value) => value.text !== undefined || value.checked !== undefined);
const notesSchema = z.object({
  notes: z.string().max(10000).nullable(),
  previous_notes: z.string().max(10000).nullable(),
});

const confirmSchema = z.object({
  option_id: z.number().int().positive().optional(),
  start_date: isoDate.optional(),
  end_date: isoDate.optional(),
  participant_ids: z.array(z.number().int().positive()).min(1).max(100),
});

function badRequest(res, parsed) {
  const issue = parsed.error.issues.find((entry) => entry.message === tripMessages.invalidDateRange);
  return res.status(400).json({
    error: issue ? tripMessages.invalidDateRange : tripMessages.invalidData,
    details: parsed.error.flatten(),
  });
}

function parseTripId(value) {
  return /^\d+$/u.test(String(value)) ? Number(value) : null;
}

function getTrip(tripId) {
  return db.prepare(`
    SELECT t.id, t.name, t.slug, t.area, t.description, t.notes, t.theme_color, t.status, t.group_id, t.start_date, t.end_date,
           t.created_by, t.created_at, t.confirmed_at, t.archived_at,
           g.slug AS group_slug, g.name AS group_name, g.theme_color AS group_theme_color,
           g.archived_at AS group_archived_at, g.created_by AS group_created_by
    FROM trips t
    LEFT JOIN groups g ON g.id = t.group_id
    WHERE t.id = ?
  `).get(tripId);
}

function getParticipant(tripId, userId) {
  return db.prepare('SELECT role, interest FROM trip_participants WHERE trip_id = ? AND user_id = ?').get(tripId, userId);
}

// Non-participants get 404 so trip ids cannot be probed.
function requireParticipant(req, res, next) {
  const tripId = req.params.slug !== undefined
    ? db.prepare('SELECT id FROM trips WHERE slug = ?').get(req.params.slug)?.id
    : parseTripId(req.params.id);
  const trip = tripId ? getTrip(tripId) : null;
  const participant = trip ? getParticipant(trip.id, req.user.id) : null;
  if (!trip || !participant) {
    return res.status(404).json({ error: tripMessages.notFound });
  }
  req.trip = trip;
  req.tripRole = participant.role;
  const isArchiveAction = ['/:id/archive', '/:id/unarchive'].includes(req.route.path);
  const isDeleteTrip = req.method === 'DELETE' && req.route.path === '/:id';
  if (trip.archived_at && !['GET', 'HEAD'].includes(req.method) && !isArchiveAction && !isDeleteTrip) {
    return res.status(409).json({ error: tripMessages.archived });
  }
  return next();
}

function requireTripAdmin(req, res, next) {
  if (req.tripRole !== 'admin') {
    return res.status(403).json({ error: tripMessages.adminRequired });
  }
  return next();
}

function requireTripContentAccess(req, res, next) {
  if (!req.trip.group_id) {
    return req.trip.status === 'proposal' ? next() : res.status(404).json({ error: tripMessages.notFound });
  }
  const member = db.prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?')
    .get(req.trip.group_id, req.user.id);
  if (!member) {
    return res.status(404).json({ error: tripMessages.notFound });
  }
  if (req.trip.group_archived_at && !['GET', 'HEAD'].includes(req.method)) {
    return res.status(409).json({ error: tripMessages.groupArchived });
  }
  return next();
}

function requireProposal(req, res, next) {
  if (req.trip.status !== 'proposal') {
    return res.status(409).json({ error: tripMessages.notProposal });
  }
  return next();
}

function toPerson(row) {
  return {
    id: Number(row.user_id),
    full_name: row.full_name,
    initials: row.initials,
    avatar_url: toAvatarUrl(row.avatar_path, row.avatar_version, row.avatar_icon),
  };
}

function getActiveInvite(tripId) {
  return db.prepare(`
    SELECT token, expires_at FROM trip_invites
    WHERE trip_id = ? AND datetime(expires_at) > datetime('now')
    ORDER BY expires_at DESC
    LIMIT 1
  `).get(tripId);
}

function canEditDescription(trip, userId) {
  if (trip.archived_at || trip.group_archived_at) return false;
  const ownerId = trip.group_id ? trip.group_created_by : trip.created_by;
  return ownerId !== null && Number(ownerId) === Number(userId);
}

function buildInviteUrl(token) {
  const origin = getTrippPublicOrigin();
  return origin ? `${origin}/join/${token}` : null;
}

function serializeTrip(trip, userId, role) {
  const participants = db.prepare(`
    SELECT tp.user_id, tp.role, tp.interest, tp.joined_at,
           u.full_name, u.initials, u.avatar_path, u.avatar_version, u.avatar_icon
    FROM trip_participants tp
    JOIN users u ON u.id = tp.user_id
    WHERE tp.trip_id = ?
    ORDER BY tp.joined_at ASC, tp.user_id ASC
  `).all(trip.id);

  const options = db.prepare(`
    SELECT id, start_date, end_date, note
    FROM trip_date_options
    WHERE trip_id = ?
    ORDER BY start_date ASC, end_date ASC, id ASC
  `).all(trip.id);

  const votes = db.prepare(`
    SELECT v.option_id, v.user_id, v.answer
    FROM trip_date_votes v
    JOIN trip_date_options o ON o.id = v.option_id
    JOIN trip_participants tp ON tp.trip_id = o.trip_id AND tp.user_id = v.user_id
    WHERE o.trip_id = ?
  `).all(trip.id);

  const dateOptions = options.map((option) => {
    const optionVotes = votes.filter((vote) => vote.option_id === option.id);
    const count = (answer) => optionVotes.filter((vote) => vote.answer === answer).length;
    const yes = count('yes');
    const maybe = count('maybe');
    return {
      ...option,
      votes: optionVotes.map((vote) => ({ user_id: Number(vote.user_id), answer: vote.answer })),
      counts: { yes, maybe, no: count('no') },
      score: (yes * 2) + maybe,
      my_answer: optionVotes.find((vote) => Number(vote.user_id) === Number(userId))?.answer ?? null,
    };
  });

  const invite = role === 'admin' && trip.status === 'proposal' && !trip.archived_at ? getActiveInvite(trip.id) : null;
  const me = participants.find((participant) => Number(participant.user_id) === Number(userId));
  const isGroupMember = trip.group_id && Boolean(db.prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?').get(trip.group_id, userId));
  const groupBalances = isGroupMember ? calculateMemberBalances(trip.group_id).map((member) => ({
    id: Number(member.id), full_name: member.full_name, balance: member.balance,
  })) : null;
  const canUpdateTheme = !trip.archived_at && (trip.group_id
    ? !trip.group_archived_at && isGroupMember && Number(trip.group_created_by) === Number(userId)
    : trip.status === 'proposal' && role === 'admin');
  const canManageArchive = role === 'admin' && (!trip.group_id || Number(trip.group_created_by) === Number(userId));
  const canEditDetails = !trip.archived_at && (trip.group_id
    ? role === 'admin' && !trip.group_archived_at && Number(trip.group_created_by) === Number(userId)
    : trip.status === 'proposal' && role === 'admin');

  return {
    id: trip.id,
    name: trip.name,
    slug: trip.slug,
    area: trip.area,
    description: trip.description,
    notes: trip.notes,
    theme_color: trip.group_id ? trip.group_theme_color : trip.theme_color,
    theme_reference_id: trip.group_id ?? trip.id,
    can_update_theme: canUpdateTheme,
    can_rename: canEditDetails,
    can_edit_description: canEditDescription(trip, userId),
    can_edit_notes: !trip.archived_at && !trip.group_archived_at,
    can_manage_archive: canManageArchive,
    can_archive: canManageArchive && !trip.archived_at && (!trip.group_id || (groupBalances !== null && groupBalances.every((member) => member.balance === 0))),
    archived_at: trip.archived_at,
    status: trip.status,
    start_date: trip.start_date,
    end_date: trip.end_date,
    created_at: trip.created_at,
    confirmed_at: trip.confirmed_at,
    my_role: role,
    is_creator: trip.created_by !== null && Number(trip.created_by) === Number(userId),
    my_interest: me?.interest ?? null,
    group: trip.group_id
      ? {
        id: trip.group_id,
        slug: trip.group_slug,
        name: trip.group_name,
        is_owner: Number(trip.group_created_by) === Number(userId),
        balances: groupBalances,
        url: trip.group_slug ? `${getFrontendPublicOrigin()}/groups/${trip.group_slug}` : null,
      }
      : null,
    participants: participants.map((participant) => ({
      ...toPerson(participant),
      role: participant.role,
      interest: participant.interest,
    })),
    date_options: dateOptions,
    invite: invite ? { token: invite.token, expires_at: invite.expires_at, url: buildInviteUrl(invite.token) } : null,
  };
}

function touchTrip(tripId) {
  db.prepare('UPDATE trips SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(tripId);
}

function insertDateOption(tripId, option, userId) {
  return db.prepare(`
    INSERT INTO trip_date_options (trip_id, start_date, end_date, note, created_by)
    VALUES (?, ?, ?, ?, ?)
  `).run(tripId, option.start_date, option.end_date, option.note ?? null, userId);
}

router.get('/', (req, res) => {
  const trips = db.prepare(`
    SELECT t.id, t.name, t.slug, t.area, t.status, t.start_date, t.end_date,
           CASE WHEN g.id IS NOT NULL THEN g.theme_color ELSE t.theme_color END AS theme_color,
           COALESCE(g.id, t.id) AS theme_reference_id,
           t.created_at, t.archived_at, tp.role AS my_role, tp.interest AS my_interest, g.slug AS group_slug,
           (SELECT COUNT(*) FROM trip_participants p WHERE p.trip_id = t.id) AS participant_count,
           (SELECT COUNT(*) FROM trip_date_options o WHERE o.trip_id = t.id) AS date_option_count,
           (SELECT start_date FROM trip_date_options o WHERE o.trip_id = t.id LIMIT 1) AS proposal_start_date,
           (SELECT end_date FROM trip_date_options o WHERE o.trip_id = t.id LIMIT 1) AS proposal_end_date,
           (
             SELECT COUNT(*) FROM trip_date_options o
             WHERE o.trip_id = t.id
               AND NOT EXISTS (SELECT 1 FROM trip_date_votes v WHERE v.option_id = o.id AND v.user_id = tp.user_id)
           ) AS my_unanswered_count
    FROM trips t
    JOIN trip_participants tp ON tp.trip_id = t.id AND tp.user_id = ?
    LEFT JOIN groups g ON g.id = t.group_id
    ORDER BY CASE WHEN t.status = 'proposal' THEN 0 ELSE 1 END ASC,
             COALESCE(t.start_date, t.created_at) DESC,
             t.id DESC
  `).all(req.user.id);

  return res.json(trips.map((trip) => ({
    ...trip,
    participant_count: Number(trip.participant_count),
    date_option_count: Number(trip.date_option_count),
    my_unanswered_count: trip.status === 'proposal' && trip.my_interest !== 'no' && Number(trip.date_option_count) > 1 ? Number(trip.my_unanswered_count) : 0,
  })));
});

router.post('/', (req, res) => {
  const parsed = createTripSchema.safeParse(req.body);
  if (!parsed.success) {
    return badRequest(res, parsed);
  }

  const data = parsed.data;
  const tx = db.transaction(() => {
    const result = db.prepare(`
      INSERT INTO trips (name, slug, area, description, created_by)
      VALUES (?, ?, ?, ?, ?)
    `).run(data.name, uniqueTripSlug(data.name), data.area, data.description ?? null, req.user.id);
    const tripId = Number(result.lastInsertRowid);
    db.prepare("INSERT INTO trip_participants (trip_id, user_id, role, interest) VALUES (?, ?, 'admin', 'yes')").run(tripId, req.user.id);
    for (const option of data.date_options) {
      insertDateOption(tripId, option, req.user.id);
    }
    logActivity({
      eventType: 'trip.created',
      action: 'create',
      actorUserId: req.user.id,
      entityType: 'trip',
      entityId: tripId,
      metadata: { name: data.name },
      ipAddress: resolveRequestIp(req),
    });
    return tripId;
  });

  const tripId = tx();
  return res.status(201).json(serializeTrip(getTrip(tripId), req.user.id, 'admin'));
});

router.get('/by-slug/:slug', requireParticipant, (req, res) => {
  return res.json(serializeTrip(req.trip, req.user.id, req.tripRole));
});

router.get('/:id', requireParticipant, (req, res) => {
  return res.json(serializeTrip(req.trip, req.user.id, req.tripRole));
});

function changeTripArchive(req, res, archive) {
  if (req.trip.group_id && Number(req.trip.group_created_by) !== Number(req.user.id)) {
    return res.status(403).json({ error: tripMessages.archiveGroupOwnerRequired });
  }
  const ipAddress = resolveRequestIp(req);
  const result = db.transaction(() => {
    const trip = getTrip(req.trip.id);
    if (archive && trip.group_id && calculateMemberBalances(trip.group_id).some((member) => Number(member.balance) !== 0)) {
      return false;
    }
    if (Boolean(trip.archived_at) !== archive) {
      db.prepare(`UPDATE trips SET archived_at = ${archive ? "datetime('now', 'localtime')" : 'NULL'}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(trip.id);
      logActivity({
        eventType: archive ? 'trip.archived' : 'trip.unarchived',
        action: archive ? 'archive' : 'unarchive',
        actorUserId: req.user.id, groupId: trip.group_id, entityType: 'trip', entityId: trip.id, ipAddress,
      });
    }
    if (trip.group_id && Boolean(trip.group_archived_at) !== archive) {
      db.prepare(`UPDATE groups SET archived_at = ${archive ? "datetime('now', 'localtime')" : 'NULL'} WHERE id = ?`).run(trip.group_id);
      logActivity({
        eventType: archive ? 'group.archived' : 'group.unarchived',
        action: archive ? 'archive' : 'unarchive',
        actorUserId: req.user.id, groupId: trip.group_id, entityType: 'group', entityId: trip.group_id,
        metadata: { source: 'tripp' }, ipAddress,
      });
    }
    return true;
  })();
  if (!result) return res.status(409).json({ error: tripMessages.openBalances });
  return res.json(serializeTrip(getTrip(req.trip.id), req.user.id, req.tripRole));
}

router.post('/:id/archive', requireParticipant, requireTripAdmin, (req, res) => changeTripArchive(req, res, true));
router.post('/:id/unarchive', requireParticipant, requireTripAdmin, (req, res) => changeTripArchive(req, res, false));

router.put('/:id/notes', requireParticipant, (req, res) => {
  if (req.trip.group_archived_at) return res.status(409).json({ error: tripMessages.groupArchived });
  const parsed = notesSchema.safeParse(req.body);
  if (!parsed.success) return badRequest(res, parsed);
  const { notes, previous_notes: previousNotes } = parsed.data;
  const result = db.prepare(`
    UPDATE trips SET notes = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND notes IS ?
  `).run(notes === '' ? null : notes, req.trip.id, previousNotes);
  if (!result.changes) return res.status(409).json({ error: tripMessages.notesChanged });
  return res.json(serializeTrip(getTrip(req.trip.id), req.user.id, req.tripRole));
});

router.patch('/:id', requireParticipant, (req, res) => {
  const parsed = updateTripSchema.safeParse(req.body);
  if (!parsed.success) {
    return badRequest(res, parsed);
  }

  const editingDescription = Object.hasOwn(req.body ?? {}, 'description');
  const editingOtherFields = ['name', 'area', 'theme_color'].some((key) => Object.hasOwn(req.body ?? {}, key));
  if (editingDescription && req.trip.group_archived_at) {
    return res.status(409).json({ error: tripMessages.groupArchived });
  }
  if (editingDescription && !canEditDescription(req.trip, req.user.id)) {
    return res.status(403).json({ error: tripMessages.descriptionOwnerRequired });
  }
  if (req.tripRole !== 'admin' && (!editingDescription || editingOtherFields)) {
    return res.status(403).json({ error: tripMessages.adminRequired });
  }

  if (req.trip.status !== 'proposal') {
    if (Object.keys(req.body ?? {}).some((key) => !['name', 'description'].includes(key))
      || (parsed.data.name === undefined && parsed.data.description === undefined)) {
      return res.status(409).json({ error: tripMessages.notProposal });
    }
    if (req.trip.group_archived_at) {
      return res.status(409).json({ error: tripMessages.groupArchived });
    }
    if (Number(req.trip.group_created_by) !== Number(req.user.id)) {
      return res.status(403).json({ error: tripMessages.groupOwnerRequired });
    }
    db.transaction(() => {
      if (parsed.data.name !== undefined && parsed.data.name !== req.trip.name) {
        renameGroupAndLinkedTrip(req.trip.group_id, parsed.data.name);
        logActivity({
          eventType: 'group.updated', action: 'update', actorUserId: req.user.id,
          groupId: req.trip.group_id, entityType: 'group', entityId: req.trip.group_id,
          metadata: { before: { name: req.trip.name }, after: { name: parsed.data.name }, source: 'tripp' },
          ipAddress: resolveRequestIp(req),
        });
      }
      if (Object.hasOwn(parsed.data, 'description')) {
        db.prepare('UPDATE trips SET description = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
          .run(parsed.data.description ?? null, req.trip.id);
      }
    })();
    return res.json(serializeTrip(getTrip(req.trip.id), req.user.id, req.tripRole));
  }

  const fields = [];
  const values = [];
  for (const key of ['name', 'area', 'description', 'theme_color']) {
    if (Object.hasOwn(req.body ?? {}, key)) {
      fields.push(`${key} = ?`);
      values.push(parsed.data[key] ?? null);
    }
  }
  if (parsed.data.name !== undefined && parsed.data.name !== req.trip.name) {
    fields.push('slug = ?');
    values.push(uniqueTripSlug(parsed.data.name, req.trip.id));
  }
  if (fields.length > 0) {
    db.prepare(`UPDATE trips SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(...values, req.trip.id);
  }
  return res.json(serializeTrip(getTrip(req.trip.id), req.user.id, req.tripRole));
});

router.delete('/:id', requireParticipant, requireTripAdmin, (req, res) => {
  if (!req.trip.archived_at) {
    return res.status(409).json({ error: tripMessages.deleteRequiresArchive });
  }
  if (req.trip.group_id && Number(req.trip.group_created_by) !== Number(req.user.id)) {
    return res.status(403).json({ error: tripMessages.deleteGroupOwnerRequired });
  }
  const ipAddress = resolveRequestIp(req);
  const deleted = db.transaction(() => {
    if (req.trip.group_id && calculateMemberBalances(req.trip.group_id).some((member) => Number(member.balance) !== 0)) {
      return false;
    }
    // Deletion events must survive the group's cascading activity log.
    logActivity({
      eventType: 'trip.deleted',
      action: 'delete',
      actorUserId: req.user.id,
      entityType: 'trip',
      entityId: req.trip.id,
      metadata: { name: req.trip.name },
      ipAddress,
    });
    db.prepare('DELETE FROM trips WHERE id = ?').run(req.trip.id);
    if (req.trip.group_id) {
      const group = db.prepare('SELECT id, name, slug FROM groups WHERE id = ?').get(req.trip.group_id);
      logActivity({
        eventType: 'group.deleted',
        action: 'delete',
        actorUserId: req.user.id,
        entityType: 'group',
        entityId: group.id,
        metadata: { name: group.name, slug: group.slug, source: 'tripp' },
        ipAddress,
      });
      db.prepare('DELETE FROM groups WHERE id = ?').run(group.id);
    }
    return true;
  })();
  if (!deleted) return res.status(409).json({ error: tripMessages.openBalances });
  return res.status(204).end();
});

router.put('/:id/interest', requireParticipant, requireProposal, (req, res) => {
  const parsed = interestSchema.safeParse(req.body);
  if (!parsed.success) {
    return badRequest(res, parsed);
  }
  if (req.trip.created_by !== null && Number(req.trip.created_by) === Number(req.user.id) && parsed.data.interest !== 'yes') {
    return res.status(403).json({ error: tripMessages.creatorMustBeInterested });
  }
  db.transaction(() => {
    db.prepare('UPDATE trip_participants SET interest = ? WHERE trip_id = ? AND user_id = ?')
      .run(parsed.data.interest, req.trip.id, req.user.id);
    if (parsed.data.interest === 'no') {
      db.prepare(`
        DELETE FROM trip_date_votes
        WHERE user_id = ? AND option_id IN (SELECT id FROM trip_date_options WHERE trip_id = ?)
      `).run(req.user.id, req.trip.id);
    }
  })();
  touchTrip(req.trip.id);
  return res.json(serializeTrip(getTrip(req.trip.id), req.user.id, req.tripRole));
});

router.post('/:id/date-options', requireParticipant, requireTripAdmin, requireProposal, (req, res) => {
  const parsed = dateRange.safeParse(req.body);
  if (!parsed.success) {
    return badRequest(res, parsed);
  }
  const count = db.prepare('SELECT COUNT(*) AS count FROM trip_date_options WHERE trip_id = ?').get(req.trip.id).count;
  if (Number(count) >= MAX_DATE_OPTIONS) {
    return res.status(400).json({ error: tripMessages.invalidData });
  }
  insertDateOption(req.trip.id, parsed.data, req.user.id);
  touchTrip(req.trip.id);
  return res.status(201).json(serializeTrip(getTrip(req.trip.id), req.user.id, req.tripRole));
});

function getDateOption(tripId, optionId) {
  if (!/^\d+$/u.test(String(optionId))) return null;
  return db.prepare('SELECT id, start_date, end_date FROM trip_date_options WHERE id = ? AND trip_id = ?').get(Number(optionId), tripId);
}

router.delete('/:id/date-options/:optionId', requireParticipant, requireTripAdmin, requireProposal, (req, res) => {
  const option = getDateOption(req.trip.id, req.params.optionId);
  if (!option) {
    return res.status(404).json({ error: tripMessages.dateOptionNotFound });
  }
  db.prepare('DELETE FROM trip_date_options WHERE id = ?').run(option.id);
  touchTrip(req.trip.id);
  return res.json(serializeTrip(getTrip(req.trip.id), req.user.id, req.tripRole));
});

router.put('/:id/date-options/:optionId/vote', requireParticipant, requireProposal, (req, res) => {
  const option = getDateOption(req.trip.id, req.params.optionId);
  if (!option) {
    return res.status(404).json({ error: tripMessages.dateOptionNotFound });
  }
  const participant = getParticipant(req.trip.id, req.user.id);
  if (participant?.interest === 'no') {
    return res.status(409).json({ error: tripMessages.notInterestedCannotVote });
  }
  const count = db.prepare('SELECT COUNT(*) AS count FROM trip_date_options WHERE trip_id = ?').get(req.trip.id).count;
  if (Number(count) < 2) {
    return res.status(409).json({ error: tripMessages.voteNeedsMultipleDates });
  }
  const parsed = voteSchema.safeParse(req.body);
  if (!parsed.success) {
    return badRequest(res, parsed);
  }
  if (parsed.data.answer === null) {
    db.prepare('DELETE FROM trip_date_votes WHERE option_id = ? AND user_id = ?').run(option.id, req.user.id);
  } else {
    db.prepare(`
      INSERT INTO trip_date_votes (option_id, user_id, answer, updated_at)
      VALUES (?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(option_id, user_id) DO UPDATE SET answer = excluded.answer, updated_at = CURRENT_TIMESTAMP
    `).run(option.id, req.user.id, parsed.data.answer);
  }
  touchTrip(req.trip.id);
  return res.json(serializeTrip(getTrip(req.trip.id), req.user.id, req.tripRole));
});

router.post('/:id/invite', requireParticipant, requireTripAdmin, requireProposal, (req, res) => {
  let invite = getActiveInvite(req.trip.id);
  if (!invite) {
    const token = randomBytes(24).toString('base64url');
    db.prepare(`
      INSERT INTO trip_invites (trip_id, token, created_by, expires_at)
      VALUES (?, ?, ?, datetime('now', ?))
    `).run(req.trip.id, token, req.user.id, `+${TRIP_INVITE_TTL_DAYS} days`);
    invite = getActiveInvite(req.trip.id);
  }
  return res.status(201).json({ token: invite.token, expires_at: invite.expires_at, url: buildInviteUrl(invite.token) });
});

router.delete('/:id/invite', requireParticipant, requireTripAdmin, (req, res) => {
  db.prepare('DELETE FROM trip_invites WHERE trip_id = ?').run(req.trip.id);
  return res.status(204).end();
});

function countAdmins(tripId) {
  return Number(db.prepare("SELECT COUNT(*) AS count FROM trip_participants WHERE trip_id = ? AND role = 'admin'").get(tripId).count);
}

router.patch('/:id/participants/:userId', requireParticipant, requireTripAdmin, (req, res) => {
  const userId = parseTripId(req.params.userId);
  const participant = userId ? getParticipant(req.trip.id, userId) : null;
  if (!participant) {
    return res.status(404).json({ error: tripMessages.participantNotFound });
  }
  const parsed = roleSchema.safeParse(req.body);
  if (!parsed.success) {
    return badRequest(res, parsed);
  }
  if (participant.role === 'admin' && parsed.data.role === 'member' && countAdmins(req.trip.id) <= 1) {
    return res.status(409).json({ error: tripMessages.lastAdmin });
  }
  db.prepare('UPDATE trip_participants SET role = ? WHERE trip_id = ? AND user_id = ?').run(parsed.data.role, req.trip.id, userId);
  const role = userId === req.user.id ? parsed.data.role : req.tripRole;
  return res.json(serializeTrip(getTrip(req.trip.id), req.user.id, role));
});

// Admins remove anyone; members may only remove themselves (leave).
router.delete('/:id/participants/:userId', requireParticipant, requireProposal, (req, res) => {
  const userId = parseTripId(req.params.userId);
  if (userId !== req.user.id && req.tripRole !== 'admin') {
    return res.status(403).json({ error: tripMessages.adminRequired });
  }
  const participant = userId ? getParticipant(req.trip.id, userId) : null;
  if (!participant) {
    return res.status(404).json({ error: tripMessages.participantNotFound });
  }
  if (participant.role === 'admin' && countAdmins(req.trip.id) <= 1) {
    return res.status(409).json({ error: tripMessages.lastAdmin });
  }
  db.transaction(() => {
    db.prepare(`
      DELETE FROM trip_date_votes
      WHERE user_id = ? AND option_id IN (SELECT id FROM trip_date_options WHERE trip_id = ?)
    `).run(userId, req.trip.id);
    db.prepare('DELETE FROM trip_participants WHERE trip_id = ? AND user_id = ?').run(req.trip.id, userId);
  })();
  if (userId === req.user.id) {
    return res.status(204).end();
  }
  return res.json(serializeTrip(getTrip(req.trip.id), req.user.id, req.tripRole));
});

function createGroupForTrip({ name, themeColor, creatorId, memberIds, ipAddress, tripId }) {
  const slug = uniqueTripSlug(name, tripId, -1);
  const result = db.prepare('INSERT INTO groups (name, slug, theme_color, mileage_rate, created_by) VALUES (?, ?, ?, ?, ?)')
    .run(name, slug, themeColor, DEFAULT_MILEAGE_RATE, creatorId);
  const groupId = Number(result.lastInsertRowid);
  logActivity({
    eventType: 'group.created',
    action: 'create',
    actorUserId: creatorId,
    targetUserId: creatorId,
    groupId,
    entityType: 'group',
    entityId: groupId,
    metadata: { name, slug, theme_color: themeColor, mileage_rate: DEFAULT_MILEAGE_RATE, source: 'tripp' },
    ipAddress,
  });

  const insertMember = db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)');
  for (const memberId of memberIds) {
    insertMember.run(groupId, memberId);
    if (memberId !== creatorId) {
      logActivity({
        eventType: 'group.member.added',
        action: 'add',
        actorUserId: creatorId,
        targetUserId: memberId,
        groupId,
        entityType: 'group_member',
        entityId: memberId,
        metadata: { source: 'tripp' },
        ipAddress,
      });
    }
  }
  return { groupId, slug };
}

router.post('/:id/confirm', requireParticipant, requireTripAdmin, (req, res) => {
  if (req.trip.status !== 'proposal') {
    return res.status(409).json({ error: tripMessages.alreadyConfirmed });
  }
  const parsed = confirmSchema.safeParse(req.body);
  if (!parsed.success) {
    return badRequest(res, parsed);
  }
  const data = parsed.data;

  let dates = null;
  if (data.option_id) {
    const option = getDateOption(req.trip.id, data.option_id);
    if (!option) {
      return res.status(404).json({ error: tripMessages.dateOptionNotFound });
    }
    dates = { start_date: option.start_date, end_date: option.end_date };
  } else if (data.start_date && data.end_date) {
    const range = dateRange.safeParse({ start_date: data.start_date, end_date: data.end_date });
    if (!range.success) {
      return badRequest(res, range);
    }
    dates = range.data;
  } else {
    return res.status(400).json({ error: tripMessages.confirmNeedsDates });
  }

  const participantIds = [...new Set(data.participant_ids)];
  if (!participantIds.includes(req.user.id)) {
    return res.status(400).json({ error: tripMessages.confirmNeedsSelf });
  }
  const knownIds = new Set(db.prepare('SELECT user_id FROM trip_participants WHERE trip_id = ?')
    .all(req.trip.id).map((row) => Number(row.user_id)));
  if (participantIds.some((id) => !knownIds.has(id))) {
    return res.status(400).json({ error: tripMessages.confirmUnknownParticipant });
  }

  const ipAddress = resolveRequestIp(req);
  const tx = db.transaction(() => {
    // Re-check inside the transaction so two admins cannot create two groups.
    const current = db.prepare('SELECT status, theme_color, name FROM trips WHERE id = ?').get(req.trip.id);
    if (current?.status !== 'proposal') {
      throw Object.assign(new Error(tripMessages.alreadyConfirmed), { status: 409 });
    }
    const name = current.name;
    const { groupId, slug } = createGroupForTrip({
      name,
      themeColor: current.theme_color || GROUP_THEME_IDS[req.trip.id % GROUP_THEME_IDS.length],
      creatorId: req.user.id,
      memberIds: participantIds,
      ipAddress,
      tripId: req.trip.id,
    });
    const placeholders = participantIds.map(() => '?').join(', ');
    db.prepare(`DELETE FROM trip_participants WHERE trip_id = ? AND user_id NOT IN (${placeholders})`)
      .run(req.trip.id, ...participantIds);
    db.prepare('DELETE FROM trip_invites WHERE trip_id = ?').run(req.trip.id);
    db.prepare(`
      UPDATE trips
      SET status = 'confirmed', group_id = ?, name = ?, slug = ?, start_date = ?, end_date = ?,
          confirmed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(groupId, name, slug, dates.start_date, dates.end_date, req.trip.id);
    logActivity({
      eventType: 'trip.confirmed',
      action: 'update',
      actorUserId: req.user.id,
      groupId,
      entityType: 'trip',
      entityId: req.trip.id,
      metadata: { name: req.trip.name, participant_count: participantIds.length, ...dates },
      ipAddress,
    });
  });

  try {
    tx();
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message });
  }

  return res.json(serializeTrip(getTrip(req.trip.id), req.user.id, req.tripRole));
});

function getTripList(tripId, listId) {
  return db.prepare('SELECT id, name FROM trip_lists WHERE id = ? AND trip_id = ?')
    .get(parseTripId(listId), tripId);
}

function getListItem(tripId, listId, itemId) {
  return db.prepare(`
    SELECT i.id, i.text, i.checked, i.checked_by, u.full_name AS checked_by_name
    FROM trip_list_items i
    JOIN trip_lists l ON l.id = i.list_id
    LEFT JOIN users u ON u.id = i.checked_by
    WHERE l.trip_id = ? AND l.id = ? AND i.id = ?
  `).get(tripId, parseTripId(listId), parseTripId(itemId));
}

function serializeListItem(item) {
  return {
    id: Number(item.id),
    text: item.text,
    checked: Boolean(item.checked),
    checked_by: item.checked_by === null ? null : { id: Number(item.checked_by), full_name: item.checked_by_name },
  };
}

router.get('/:id/lists', requireParticipant, requireTripContentAccess, (req, res) => {
  const lists = db.prepare('SELECT id, name FROM trip_lists WHERE trip_id = ? ORDER BY activity_order DESC, id DESC').all(req.trip.id);
  const items = db.prepare(`
    SELECT i.id, i.list_id, i.text, i.checked, i.checked_by, u.full_name AS checked_by_name
    FROM trip_list_items i
    JOIN trip_lists l ON l.id = i.list_id
    LEFT JOIN users u ON u.id = i.checked_by
    WHERE l.trip_id = ?
    ORDER BY i.sort, i.id
  `).all(req.trip.id);
  const byList = new Map(lists.map((list) => [list.id, { ...list, items: [] }]));
  for (const item of items) byList.get(item.list_id).items.push(serializeListItem(item));
  return res.json([...byList.values()]);
});

router.post('/:id/lists', requireParticipant, requireTripContentAccess, (req, res) => {
  const parsed = listSchema.safeParse(req.body);
  if (!parsed.success) return badRequest(res, parsed);
  const result = db.prepare('INSERT INTO trip_lists (trip_id, name) VALUES (?, ?)').run(req.trip.id, parsed.data.name);
  touchTrip(req.trip.id);
  return res.status(201).json({ id: Number(result.lastInsertRowid), name: parsed.data.name, items: [] });
});

router.patch('/:id/lists/:listId', requireParticipant, requireTripContentAccess, (req, res) => {
  const list = getTripList(req.trip.id, req.params.listId);
  if (!list) return res.status(404).json({ error: tripMessages.listNotFound });
  const parsed = listSchema.safeParse(req.body);
  if (!parsed.success) return badRequest(res, parsed);
  db.prepare('UPDATE trip_lists SET name = ? WHERE id = ?').run(parsed.data.name, list.id);
  touchTrip(req.trip.id);
  return res.json({ id: list.id, name: parsed.data.name });
});

router.delete('/:id/lists/:listId', requireParticipant, requireTripContentAccess, (req, res) => {
  const list = getTripList(req.trip.id, req.params.listId);
  if (!list) return res.status(404).json({ error: tripMessages.listNotFound });
  db.prepare('DELETE FROM trip_lists WHERE id = ?').run(list.id);
  touchTrip(req.trip.id);
  return res.status(204).end();
});

router.post('/:id/lists/:listId/items', requireParticipant, requireTripContentAccess, (req, res) => {
  const list = getTripList(req.trip.id, req.params.listId);
  if (!list) return res.status(404).json({ error: tripMessages.listNotFound });
  const parsed = listItemSchema.safeParse(req.body);
  if (!parsed.success) return badRequest(res, parsed);
  const result = db.prepare(`
    INSERT INTO trip_list_items (list_id, text, sort)
    VALUES (?, ?, (SELECT COALESCE(MAX(sort) + 1, 0) FROM trip_list_items WHERE list_id = ?))
  `).run(list.id, parsed.data.text, list.id);
  touchTrip(req.trip.id);
  return res.status(201).json(serializeListItem(getListItem(req.trip.id, list.id, Number(result.lastInsertRowid))));
});

router.put('/:id/lists/:listId/items/order', requireParticipant, requireTripContentAccess, (req, res) => {
  const list = getTripList(req.trip.id, req.params.listId);
  if (!list) return res.status(404).json({ error: tripMessages.listNotFound });
  const parsed = listItemOrderSchema.safeParse(req.body);
  if (!parsed.success) return badRequest(res, parsed);
  const ids = parsed.data.item_ids;
  const reorder = db.transaction(() => {
    const existing = new Set(db.prepare('SELECT id FROM trip_list_items WHERE list_id = ?').all(list.id).map((item) => item.id));
    if (ids.length !== existing.size || new Set(ids).size !== ids.length || ids.some((id) => !existing.has(id))) return false;
    const update = db.prepare('UPDATE trip_list_items SET sort = ? WHERE id = ? AND list_id = ?');
    ids.forEach((id, index) => update.run(index, id, list.id));
    touchTrip(req.trip.id);
    return true;
  });
  if (!reorder()) return res.status(409).json({ error: tripMessages.listOrderChanged });
  return res.status(204).end();
});

router.patch('/:id/lists/:listId/items/:itemId', requireParticipant, requireTripContentAccess, (req, res) => {
  const item = getListItem(req.trip.id, req.params.listId, req.params.itemId);
  if (!item) return res.status(404).json({ error: tripMessages.listItemNotFound });
  const parsed = updateListItemSchema.safeParse(req.body);
  if (!parsed.success) return badRequest(res, parsed);
  const checked = parsed.data.checked ?? Boolean(item.checked);
  const checkedBy = parsed.data.checked === undefined ? item.checked_by
    : checked ? (item.checked ? item.checked_by : req.user.id) : null;
  const completing = !item.checked && checked;
  const reactivating = Boolean(item.checked) && !checked;
  db.prepare(`
    UPDATE trip_list_items SET text = ?, checked = ?, checked_by = ?,
      sort = CASE
        WHEN ? THEN (SELECT COALESCE(MIN(sort) - 1, 0) FROM trip_list_items WHERE list_id = ?)
        WHEN ? THEN (SELECT COALESCE(MAX(sort) + 1, 0) FROM trip_list_items WHERE list_id = ?)
        ELSE sort
      END
    WHERE id = ?
  `).run(parsed.data.text ?? item.text, Number(checked), checkedBy,
    completing ? 1 : 0, parseTripId(req.params.listId),
    reactivating ? 1 : 0, parseTripId(req.params.listId), item.id);
  touchTrip(req.trip.id);
  return res.json(serializeListItem(getListItem(req.trip.id, req.params.listId, item.id)));
});

router.delete('/:id/lists/:listId/items/:itemId', requireParticipant, requireTripContentAccess, (req, res) => {
  const item = getListItem(req.trip.id, req.params.listId, req.params.itemId);
  if (!item) return res.status(404).json({ error: tripMessages.listItemNotFound });
  db.prepare('DELETE FROM trip_list_items WHERE id = ?').run(item.id);
  touchTrip(req.trip.id);
  return res.status(204).end();
});

function serializePlace(place) {
  return {
    id: Number(place.id),
    trip_id: Number(place.trip_id),
    name: place.name,
    lat: place.lat,
    lng: place.lng,
    show_weather: Boolean(place.show_weather),
    is_main: Boolean(place.is_main),
    url: place.url,
    notes: place.notes,
    sort: place.sort,
    created_by: place.created_by === null ? null : Number(place.created_by),
  };
}

router.get('/:id/places', requireParticipant, requireTripContentAccess, (req, res) => {
  const places = db.prepare(`
    SELECT id, trip_id, name, lat, lng, show_weather, is_main, url, notes, sort, created_by
    FROM trip_places
    WHERE trip_id = ?
    ORDER BY sort ASC, id ASC
  `).all(req.trip.id).map(serializePlace);
  return res.json(places);
});

router.put('/:id/places/order', requireParticipant, requireTripContentAccess, (req, res) => {
  const parsed = placeOrderSchema.safeParse(req.body);
  if (!parsed.success) return badRequest(res, parsed);
  const ids = parsed.data.place_ids;
  const reorder = db.transaction(() => {
    const current = db.prepare('SELECT id FROM trip_places WHERE trip_id = ?').all(req.trip.id);
    const existing = new Set(current.map((place) => place.id));
    if (ids.length !== existing.size || new Set(ids).size !== ids.length || ids.some((id) => !existing.has(id))) {
      return false;
    }
    const update = db.prepare('UPDATE trip_places SET sort = ? WHERE trip_id = ? AND id = ?');
    ids.forEach((id, index) => update.run(index, req.trip.id, id));
    touchTrip(req.trip.id);
    return true;
  });
  if (!reorder()) return res.status(409).json({ error: tripMessages.placeOrderChanged });
  const places = db.prepare('SELECT * FROM trip_places WHERE trip_id = ? ORDER BY sort ASC, id ASC')
    .all(req.trip.id).map(serializePlace);
  return res.json(places);
});

router.post('/:id/places/resolve', requireParticipant, requireTripContentAccess, async (req, res) => {
  try {
    return res.json(await resolvePlace(req.body?.input));
  } catch (error) {
    if (error instanceof PlaceResolutionError) return res.status(422).json({ error: tripMessages.placeResolveFailed });
    throw error;
  }
});

router.post('/:id/places', requireParticipant, requireTripContentAccess, (req, res) => {
  const parsed = placeSchema.safeParse(req.body);
  if (!parsed.success) {
    return badRequest(res, parsed);
  }
  const user = db.prepare('SELECT is_placeholder FROM users WHERE id = ?').get(req.user.id);
  if (user?.is_placeholder) {
    return res.status(403).json({ error: tripMessages.placeholderCannotEdit });
  }
  const data = parsed.data;
  const create = db.transaction(() => {
    const counts = db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(show_weather), 0) AS weather FROM trip_places WHERE trip_id = ?').get(req.trip.id);
    const showWeather = data.show_weather ?? (counts.total < 3);
    if (showWeather && counts.weather >= 3) return null;
    const isMain = counts.total === 0 || data.is_main === true;
    if (isMain) db.prepare('UPDATE trip_places SET is_main = 0 WHERE trip_id = ? AND is_main = 1').run(req.trip.id);
    const result = db.prepare(`
      INSERT INTO trip_places (trip_id, name, lat, lng, show_weather, is_main, url, notes, sort, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, (SELECT COALESCE(MAX(sort) + 1, 0) FROM trip_places WHERE trip_id = ?)), ?)
    `).run(req.trip.id, data.name, Number(data.lat.toFixed(5)), Number(data.lng.toFixed(5)),
      Number(showWeather), Number(isMain), data.url ?? null, data.notes ?? null, data.sort ?? null, req.trip.id, req.user.id);
    touchTrip(req.trip.id);
    return db.prepare('SELECT * FROM trip_places WHERE id = ?').get(Number(result.lastInsertRowid));
  });
  const place = create.immediate();
  if (!place) return res.status(409).json({ error: tripMessages.placeWeatherLimit });
  return res.status(201).json(serializePlace(place));
});

router.patch('/:id/places/:placeId', requireParticipant, requireTripContentAccess, (req, res) => {
  const placeId = /^\d+$/u.test(String(req.params.placeId)) ? Number(req.params.placeId) : null;
  const update = db.transaction(() => {
    const place = placeId ? db.prepare('SELECT * FROM trip_places WHERE id = ? AND trip_id = ?').get(placeId, req.trip.id) : null;
    if (!place) return { status: 404, error: tripMessages.placeNotFound };
    const parsed = updatePlaceSchema.safeParse(req.body);
    if (!parsed.success) return { invalid: parsed };
    const data = parsed.data;
    if (data.is_main === false && place.is_main) return { status: 409, error: tripMessages.placeMainRequired };
    if (data.show_weather === true && !place.show_weather) {
      const { count } = db.prepare('SELECT COUNT(*) AS count FROM trip_places WHERE trip_id = ? AND show_weather = 1').get(req.trip.id);
      if (count >= 3) return { status: 409, error: tripMessages.placeWeatherLimit };
    }
    if (data.is_main === true && !place.is_main) {
      db.prepare('UPDATE trip_places SET is_main = 0 WHERE trip_id = ? AND is_main = 1').run(req.trip.id);
    }
    const next = {
      name: data.name ?? place.name,
      lat: data.lat === undefined ? place.lat : Number(data.lat.toFixed(5)),
      lng: data.lng === undefined ? place.lng : Number(data.lng.toFixed(5)),
      show_weather: data.show_weather === undefined ? place.show_weather : Number(data.show_weather),
      is_main: data.is_main === undefined ? place.is_main : Number(data.is_main),
      url: data.url === undefined ? place.url : data.url,
      notes: data.notes === undefined ? place.notes : data.notes,
      sort: data.sort ?? place.sort,
    };
    db.prepare(`
      UPDATE trip_places
      SET name = ?, lat = ?, lng = ?, show_weather = ?, is_main = ?, url = ?, notes = ?, sort = ?
      WHERE id = ? AND trip_id = ?
    `).run(next.name, next.lat, next.lng, next.show_weather, next.is_main, next.url, next.notes, next.sort, place.id, req.trip.id);
    touchTrip(req.trip.id);
    return { place: db.prepare('SELECT * FROM trip_places WHERE id = ?').get(place.id) };
  });
  const result = update.immediate();
  if (result.invalid) return badRequest(res, result.invalid);
  if (result.error) return res.status(result.status).json({ error: result.error });
  return res.json(serializePlace(result.place));
});

router.delete('/:id/places/:placeId', requireParticipant, requireTripContentAccess, (req, res) => {
  const placeId = /^\d+$/u.test(String(req.params.placeId)) ? Number(req.params.placeId) : null;
  const remove = db.transaction(() => {
    const place = placeId ? db.prepare('SELECT id, is_main FROM trip_places WHERE id = ? AND trip_id = ?').get(placeId, req.trip.id) : null;
    if (!place) return false;
    db.prepare('DELETE FROM trip_places WHERE id = ? AND trip_id = ?').run(place.id, req.trip.id);
    if (place.is_main) {
      db.prepare('UPDATE trip_places SET is_main = 1 WHERE id = (SELECT id FROM trip_places WHERE trip_id = ? ORDER BY sort, id LIMIT 1)').run(req.trip.id);
    }
    touchTrip(req.trip.id);
    return true;
  });
  if (!remove.immediate()) return res.status(404).json({ error: tripMessages.placeNotFound });
  return res.status(204).end();
});

router.get('/:id/places/:placeId/weather', requireParticipant, requireTripContentAccess, async (req, res) => {
  const placeId = /^\d+$/u.test(String(req.params.placeId)) ? Number(req.params.placeId) : null;
  const place = placeId ? db.prepare('SELECT lat, lng FROM trip_places WHERE id = ? AND trip_id = ?').get(placeId, req.trip.id) : null;
  if (!place) {
    return res.status(404).json({ error: tripMessages.invalidData });
  }

  const options = { lat: place.lat, lng: place.lng, now: new Date() };
  const optionalWeather = async (operation) => {
    try {
      return await operation(options);
    } catch (error) {
      if (error instanceof WeatherUnavailableError) return null;
      throw error;
    }
  };
  const [yr, openMeteo] = await Promise.all([
    optionalWeather(getWeatherForecast),
    optionalWeather(getOpenMeteoWeather),
  ]);
  if (!yr && !openMeteo) return res.status(503).json({ error: tripMessages.weatherUnavailable });
  return res.json({
    forecast: [...(openMeteo?.history ?? []), ...(yr?.forecast ?? [])],
    stale: yr?.stale ?? false,
    time_zone: (yr ?? openMeteo).time_zone,
    today: (yr ?? openMeteo).today,
    yr_unavailable: !yr || !yr.forecast.length,
    open_meteo_forecast: openMeteo?.forecast ?? [],
    open_meteo_unavailable: !openMeteo?.forecast.length,
    open_meteo_stale: openMeteo?.stale ?? false,
    history_unavailable: !openMeteo?.history.length,
    history_stale: Boolean(openMeteo?.stale && openMeteo.history.length),
  });
});

export default router;
