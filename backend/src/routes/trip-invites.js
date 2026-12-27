import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import authMiddleware, { requireInteractiveSession } from '../middleware/auth.js';
import { db } from '../db/database.js';
import { logActivity, resolveRequestIp } from '../utils/activity-log.js';
import { tripMessages } from '../i18n/sv-se.js';

const router = express.Router();
const tripInviteRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: tripMessages.rateLimited },
});
router.use(tripInviteRateLimit);

const acceptInviteSchema = z.object({
  interest: z.enum(['yes', 'maybe', 'no']).optional(),
  date_votes: z.array(z.object({
    option_id: z.number().int().positive(),
    answer: z.enum(['yes', 'maybe', 'no']),
  })).max(12).optional(),
});

function getValidTripInvite(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/u.test(token)) {
    return null;
  }
  return db.prepare(`
    SELECT ti.trip_id, t.slug, t.name, t.area, t.description, t.status, t.created_by,
           u.full_name AS created_by_name
    FROM trip_invites ti
    JOIN trips t ON t.id = ti.trip_id
    LEFT JOIN users u ON u.id = t.created_by
    WHERE ti.token = ? AND datetime(ti.expires_at) > datetime('now') AND t.status = 'proposal' AND t.archived_at IS NULL
  `).get(token);
}

// Public: minimal trip info so an invitee can see what they are joining before logging in.
router.get('/:token', (req, res) => {
  const invite = getValidTripInvite(req.params.token);
  if (!invite) {
    return res.status(410).json({ error: tripMessages.invalidInvite });
  }
  const participantCount = db.prepare('SELECT COUNT(*) AS count FROM trip_participants WHERE trip_id = ?').get(invite.trip_id).count;
  const dateOptions = db.prepare(`
    SELECT id, start_date, end_date, note FROM trip_date_options WHERE trip_id = ? ORDER BY start_date ASC, id ASC
  `).all(invite.trip_id);

  return res.json({
    trip: {
      name: invite.name,
      area: invite.area,
      description: invite.description,
      created_by_name: invite.created_by_name,
      participant_count: Number(participantCount),
      date_options: dateOptions,
    },
  });
});

router.post('/:token/accept', authMiddleware, requireInteractiveSession, (req, res) => {
  const invite = getValidTripInvite(req.params.token);
  if (!invite) {
    return res.status(410).json({ error: tripMessages.invalidInvite });
  }

  const parsed = acceptInviteSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({ error: tripMessages.invalidData, details: parsed.error.flatten() });
  }
  const interest = parsed.data.interest;
  const dateVotes = parsed.data.date_votes ?? [];
  if (dateVotes.length > 0) {
    if (interest !== 'yes' && interest !== 'maybe') {
      return res.status(409).json({ error: tripMessages.notInterestedCannotVote });
    }
    const options = db.prepare('SELECT id FROM trip_date_options WHERE trip_id = ?').all(invite.trip_id);
    if (options.length < 2) {
      return res.status(409).json({ error: tripMessages.voteNeedsMultipleDates });
    }
    const optionIds = new Set(options.map((option) => option.id));
    const voteIds = new Set(dateVotes.map((vote) => vote.option_id));
    if (voteIds.size !== dateVotes.length || dateVotes.some((vote) => !optionIds.has(vote.option_id))) {
      return res.status(400).json({ error: tripMessages.invalidData });
    }
  }
  const isCreator = invite.created_by !== null && Number(invite.created_by) === Number(req.user.id);
  if (isCreator && interest !== undefined && interest !== 'yes') {
    return res.status(403).json({ error: tripMessages.creatorMustBeInterested });
  }

  const result = db.transaction(() => {
    const inserted = db.prepare(`
      INSERT OR IGNORE INTO trip_participants (trip_id, user_id, role, interest) VALUES (?, ?, 'member', ?)
    `).run(invite.trip_id, req.user.id, isCreator ? 'yes' : interest ?? null);

    if (inserted.changes > 0) {
      logActivity({
        eventType: 'trip.participant.joined',
        action: 'add',
        actorUserId: req.user.id,
        targetUserId: req.user.id,
        entityType: 'trip',
        entityId: invite.trip_id,
        ipAddress: resolveRequestIp(req),
      });
    } else if (interest !== undefined) {
      db.prepare('UPDATE trip_participants SET interest = ? WHERE trip_id = ? AND user_id = ?')
        .run(interest, invite.trip_id, req.user.id);
    }

    if (interest === 'no') {
      db.prepare(`
        DELETE FROM trip_date_votes
        WHERE user_id = ? AND option_id IN (SELECT id FROM trip_date_options WHERE trip_id = ?)
      `).run(req.user.id, invite.trip_id);
    }

    const saveVote = db.prepare(`
      INSERT INTO trip_date_votes (option_id, user_id, answer, updated_at)
      VALUES (?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(option_id, user_id) DO UPDATE SET answer = excluded.answer, updated_at = CURRENT_TIMESTAMP
    `);
    for (const vote of dateVotes) {
      saveVote.run(vote.option_id, req.user.id, vote.answer);
    }

    if (interest !== undefined) {
      db.prepare('UPDATE trips SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(invite.trip_id);
    }
    return inserted;
  })();

  return res.json({ trip_id: invite.trip_id, trip_slug: invite.slug, already_participant: result.changes === 0 });
});

export default router;
