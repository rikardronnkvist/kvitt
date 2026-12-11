import express from 'express';
import { z } from 'zod';
import authMiddleware from '../middleware/auth.js';
import { db } from '../db/database.js';
import { calculateBalances, changesFormerMemberBalance, getSettlementBalanceEffects } from '../utils/balance.js';
import { groupMembershipMessages } from '../i18n/sv-se.js';
import { toAvatarUrl } from '../utils/avatar.js';
import { logActivity, resolveRequestIp } from '../utils/activity-log.js';

const router = express.Router();
router.use(authMiddleware);

const settlementSchema = z.object({
  payer_id: z.number().int().positive(),
  receiver_id: z.number().int().positive(),
  amount: z.number().int().positive(),
  settled_at: z.string().trim().optional(),
});

function formatLocalDateTime(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function normalizeSettledAt(input) {
  if (!input) return null;
  const text = String(input).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (!match) return null;

  const [, yearText, monthText, dayText, hourText, minuteText, secondText = '0'] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);

  const parsed = new Date(year, month - 1, day, hour, minute, second, 0);
  if (
    Number.isNaN(parsed.getTime())
    || parsed.getFullYear() !== year
    || parsed.getMonth() !== month - 1
    || parsed.getDate() !== day
    || parsed.getHours() !== hour
    || parsed.getMinutes() !== minute
    || parsed.getSeconds() !== second
  ) {
    return null;
  }

  return formatLocalDateTime(parsed);
}

function requireMembership(groupId, userId) {
  return db.prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?').get(groupId, userId);
}

function isGroupArchived(groupId) {
  const group = db.prepare('SELECT archived_at FROM groups WHERE id = ?').get(groupId);
  return Boolean(group?.archived_at);
}

function getSettlementSnapshot(settlementId) {
  const settlement = db.prepare(`
    SELECT id, group_id, payer_id, receiver_id, amount, settled_at
    FROM settlements
    WHERE id = ?
  `).get(settlementId);

  if (!settlement) {
    return null;
  }

  return {
    id: settlement.id,
    group_id: settlement.group_id,
    payer_id: settlement.payer_id,
    receiver_id: settlement.receiver_id,
    amount: Math.round(Number(settlement.amount)),
    settled_at: settlement.settled_at,
  };
}

router.get('/:groupId', (req, res) => {
  const groupId = Number(req.params.groupId);
  if (!requireMembership(groupId, req.user.id)) {
    return res.status(403).json({ error: 'Du har inte åtkomst till den här gruppen.' });
  }

  const settlements = db.prepare(`
    SELECT s.id, s.group_id, s.payer_id, s.receiver_id, s.amount, s.settled_at,
           payer.full_name AS payer_full_name,
           payer.initials AS payer_initials,
           payer.avatar_path AS payer_avatar_path,
           payer.avatar_version AS payer_avatar_version,
           payer.avatar_icon AS payer_avatar_icon,
           receiver.full_name AS receiver_full_name,
           receiver.initials AS receiver_initials,
           receiver.avatar_path AS receiver_avatar_path,
           receiver.avatar_version AS receiver_avatar_version,
           receiver.avatar_icon AS receiver_avatar_icon
    FROM settlements s
    JOIN users payer ON payer.id = s.payer_id
    JOIN users receiver ON receiver.id = s.receiver_id
    WHERE s.group_id = ?
    ORDER BY s.settled_at DESC, s.id DESC
  `).all(groupId).map((settlement) => {
    const {
      payer_avatar_path: payerAvatarPath,
      payer_avatar_version: payerAvatarVersion,
      payer_avatar_icon: payerAvatarIcon,
      receiver_avatar_path: receiverAvatarPath,
      receiver_avatar_version: receiverAvatarVersion,
      receiver_avatar_icon: receiverAvatarIcon,
      ...rest
    } = settlement;

    return {
      ...rest,
      amount: Math.round(Number(rest.amount)),
      payer_avatar_url: toAvatarUrl(payerAvatarPath, payerAvatarVersion, payerAvatarIcon),
      receiver_avatar_url: toAvatarUrl(receiverAvatarPath, receiverAvatarVersion, receiverAvatarIcon),
    };
  });

  return res.json(settlements);
});

router.post('/:groupId', (req, res) => {
  const groupId = Number(req.params.groupId);
  const ipAddress = resolveRequestIp(req);
  if (!requireMembership(groupId, req.user.id)) {
    return res.status(403).json({ error: 'Du har inte åtkomst till den här gruppen.' });
  }
  if (isGroupArchived(groupId)) {
    return res.status(409).json({ error: 'Gruppen är arkiverad och skrivskyddad.' });
  }

  const parsed = settlementSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Ogiltig betalningsdata.', details: parsed.error.flatten() });
  }

  const { payer_id, receiver_id, amount } = parsed.data;
  const settledAt = parsed.data.settled_at ? normalizeSettledAt(parsed.data.settled_at) : null;
  if (payer_id === receiver_id) {
    return res.status(400).json({ error: 'Betalare och mottagare måste vara olika personer.' });
  }
  if (parsed.data.settled_at && !settledAt) {
    return res.status(400).json({ error: 'Ogiltigt datum eller tid för betalningen.' });
  }

  const members = db.prepare('SELECT user_id FROM group_members WHERE group_id = ?').all(groupId).map((row) => row.user_id);
  const memberIds = new Set(members);
  if (!memberIds.has(payer_id) || !memberIds.has(receiver_id)) {
    return res.status(400).json({ error: 'Båda användarna måste vara medlemmar i gruppen.' });
  }

  const result = db.transaction(() => {
    const insertResult = db.prepare(`
      INSERT INTO settlements (group_id, payer_id, receiver_id, amount, settled_at)
      VALUES (?, ?, ?, ?, COALESCE(?, datetime('now', 'localtime')))
    `).run(groupId, payer_id, receiver_id, amount, settledAt);

    logActivity({
      eventType: 'settlement.created',
      action: 'create',
      actorUserId: req.user.id,
      groupId,
      entityType: 'settlement',
      entityId: Number(insertResult.lastInsertRowid),
      metadata: {
        payer_id,
        receiver_id,
        amount,
        settled_at: settledAt,
      },
      ipAddress,
    });

    return insertResult;
  })();

  const settlement = db.prepare(`
    SELECT s.id, s.group_id, s.payer_id, s.receiver_id, s.amount, s.settled_at,
           payer.full_name AS payer_full_name,
           payer.initials AS payer_initials,
           payer.avatar_path AS payer_avatar_path,
           payer.avatar_version AS payer_avatar_version,
           payer.avatar_icon AS payer_avatar_icon,
           receiver.full_name AS receiver_full_name,
           receiver.initials AS receiver_initials,
           receiver.avatar_path AS receiver_avatar_path,
           receiver.avatar_version AS receiver_avatar_version,
           receiver.avatar_icon AS receiver_avatar_icon
    FROM settlements s
    JOIN users payer ON payer.id = s.payer_id
    JOIN users receiver ON receiver.id = s.receiver_id
    WHERE s.id = ?
  `).get(result.lastInsertRowid);

  const {
    payer_avatar_path: createdPayerAvatarPath,
    payer_avatar_version: createdPayerAvatarVersion,
    payer_avatar_icon: createdPayerAvatarIcon,
    receiver_avatar_path: createdReceiverAvatarPath,
    receiver_avatar_version: createdReceiverAvatarVersion,
    receiver_avatar_icon: createdReceiverAvatarIcon,
    ...createdSettlement
  } = settlement;

  return res.status(201).json({
    ...createdSettlement,
    amount: Math.round(Number(createdSettlement.amount)),
    payer_avatar_url: toAvatarUrl(createdPayerAvatarPath, createdPayerAvatarVersion, createdPayerAvatarIcon),
    receiver_avatar_url: toAvatarUrl(createdReceiverAvatarPath, createdReceiverAvatarVersion, createdReceiverAvatarIcon),
  });
});

router.put('/:groupId/:settlementId', (req, res) => {
  const groupId = Number(req.params.groupId);
  const settlementId = Number(req.params.settlementId);
  const ipAddress = resolveRequestIp(req);

  if (!requireMembership(groupId, req.user.id)) {
    return res.status(403).json({ error: 'Du har inte åtkomst till den här gruppen.' });
  }
  if (isGroupArchived(groupId)) {
    return res.status(409).json({ error: 'Gruppen är arkiverad och skrivskyddad.' });
  }

  const parsed = settlementSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Ogiltig betalningsdata.', details: parsed.error.flatten() });
  }

  const { payer_id, receiver_id, amount } = parsed.data;
  const settledAt = parsed.data.settled_at ? normalizeSettledAt(parsed.data.settled_at) : null;
  if (payer_id === receiver_id) {
    return res.status(400).json({ error: 'Betalare och mottagare måste vara olika personer.' });
  }
  if (parsed.data.settled_at && !settledAt) {
    return res.status(400).json({ error: 'Ogiltigt datum eller tid för betalningen.' });
  }

  const existing = getSettlementSnapshot(settlementId);
  if (existing && Number(existing.group_id) !== Number(groupId)) {
    return res.status(404).json({ error: 'Betalningen hittades inte.' });
  }
  if (!existing) {
    return res.status(404).json({ error: 'Betalningen hittades inte.' });
  }

  const members = db.prepare('SELECT user_id FROM group_members WHERE group_id = ?').all(groupId).map((row) => row.user_id);
  // Former members who already take part in this settlement may stay on it when it is edited.
  const allowedParticipantIds = new Set([...members, existing.payer_id, existing.receiver_id]);
  if (!allowedParticipantIds.has(payer_id) || !allowedParticipantIds.has(receiver_id)) {
    return res.status(400).json({ error: 'Båda användarna måste vara medlemmar i gruppen.' });
  }
  if (changesFormerMemberBalance(groupId, getSettlementBalanceEffects(existing), getSettlementBalanceEffects({ payer_id, receiver_id, amount }))) {
    return res.status(400).json({ error: groupMembershipMessages.formerMemberBalanceChanged });
  }

  db.transaction(() => {
    db.prepare(`
      UPDATE settlements
      SET payer_id = ?, receiver_id = ?, amount = ?, settled_at = COALESCE(?, settled_at)
      WHERE id = ?
    `).run(payer_id, receiver_id, amount, settledAt, settlementId);

    logActivity({
      eventType: 'settlement.updated',
      action: 'update',
      actorUserId: req.user.id,
      groupId,
      entityType: 'settlement',
      entityId: settlementId,
      metadata: {
        before: existing,
        after: {
          id: settlementId,
          group_id: groupId,
          payer_id,
          receiver_id,
          amount,
          settled_at: settledAt || existing.settled_at,
        },
      },
      ipAddress,
    });
  })();

  const settlement = db.prepare(`
    SELECT s.id, s.group_id, s.payer_id, s.receiver_id, s.amount, s.settled_at,
           payer.full_name AS payer_full_name,
           payer.initials AS payer_initials,
           payer.avatar_path AS payer_avatar_path,
           payer.avatar_version AS payer_avatar_version,
           payer.avatar_icon AS payer_avatar_icon,
           receiver.full_name AS receiver_full_name,
           receiver.initials AS receiver_initials,
           receiver.avatar_path AS receiver_avatar_path,
           receiver.avatar_version AS receiver_avatar_version,
           receiver.avatar_icon AS receiver_avatar_icon
    FROM settlements s
    JOIN users payer ON payer.id = s.payer_id
    JOIN users receiver ON receiver.id = s.receiver_id
    WHERE s.id = ?
  `).get(settlementId);

  const {
    payer_avatar_path: updatedPayerAvatarPath,
    payer_avatar_version: updatedPayerAvatarVersion,
    payer_avatar_icon: updatedPayerAvatarIcon,
    receiver_avatar_path: updatedReceiverAvatarPath,
    receiver_avatar_version: updatedReceiverAvatarVersion,
    receiver_avatar_icon: updatedReceiverAvatarIcon,
    ...updatedSettlement
  } = settlement;

  return res.json({
    ...updatedSettlement,
    amount: Math.round(Number(updatedSettlement.amount)),
    payer_avatar_url: toAvatarUrl(updatedPayerAvatarPath, updatedPayerAvatarVersion, updatedPayerAvatarIcon),
    receiver_avatar_url: toAvatarUrl(updatedReceiverAvatarPath, updatedReceiverAvatarVersion, updatedReceiverAvatarIcon),
  });
});

router.delete('/:groupId/:settlementId', (req, res) => {
  const groupId = Number(req.params.groupId);
  const settlementId = Number(req.params.settlementId);
  const ipAddress = resolveRequestIp(req);

  if (!requireMembership(groupId, req.user.id)) {
    return res.status(403).json({ error: 'Du har inte åtkomst till den här gruppen.' });
  }
  if (isGroupArchived(groupId)) {
    return res.status(409).json({ error: 'Gruppen är arkiverad och skrivskyddad.' });
  }

  const existing = getSettlementSnapshot(settlementId);
  if (existing && Number(existing.group_id) !== Number(groupId)) {
    return res.status(404).json({ error: 'Betalningen hittades inte.' });
  }
  if (!existing) {
    return res.status(404).json({ error: 'Betalningen hittades inte.' });
  }
  if (changesFormerMemberBalance(groupId, getSettlementBalanceEffects(existing), new Map())) {
    return res.status(400).json({ error: groupMembershipMessages.formerMemberBalanceChanged });
  }

  db.transaction(() => {
    db.prepare('DELETE FROM settlements WHERE id = ?').run(settlementId);
    logActivity({
      eventType: 'settlement.deleted',
      action: 'delete',
      actorUserId: req.user.id,
      groupId,
      entityType: 'settlement',
      entityId: settlementId,
      metadata: {
        before: existing,
      },
      ipAddress,
    });
  })();

  return res.status(204).end();
});

router.get('/:groupId/balances', (req, res) => {
  const groupId = Number(req.params.groupId);
  if (!requireMembership(groupId, req.user.id)) {
    return res.status(403).json({ error: 'Du har inte åtkomst till den här gruppen.' });
  }

  try {
    return res.json(calculateBalances(groupId));
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message || 'Kunde inte räkna ut saldon.' });
  }
});

export default router;
