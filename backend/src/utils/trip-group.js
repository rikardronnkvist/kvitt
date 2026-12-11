import { db } from '../db/database.js';
import { logActivity } from './activity-log.js';
import { createUniqueSlug, isReservedTripSlug, slugifyGroupName } from './slug.js';

export function hasLinkedTrip(groupId) {
  return Boolean(db.prepare('SELECT 1 FROM trips WHERE group_id = ?').get(groupId));
}

export function unarchiveLinkedTrip(groupId, actorUserId, ipAddress) {
  const trip = db.prepare('SELECT id FROM trips WHERE group_id = ? AND archived_at IS NOT NULL').get(groupId);
  if (!trip) return;
  db.prepare('UPDATE trips SET archived_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(trip.id);
  logActivity({
    eventType: 'trip.unarchived', action: 'unarchive', actorUserId, groupId,
    entityType: 'trip', entityId: trip.id, metadata: { source: 'kvitt' }, ipAddress,
  });
}

export function uniqueTripSlug(name, tripId = null, groupId = null) {
  return createUniqueSlug(slugifyGroupName(name), (slug) => (
    isReservedTripSlug(slug)
    || Boolean(db.prepare('SELECT 1 FROM trips WHERE slug = ? AND id IS NOT ?').get(slug, tripId))
    || (groupId !== null && Boolean(db.prepare('SELECT 1 FROM groups WHERE slug = ? AND id != ?').get(slug, groupId)))
  ));
}

export function renameGroupAndLinkedTrip(groupId, name) {
  return db.transaction(() => {
    const group = db.prepare('SELECT name, slug FROM groups WHERE id = ?').get(groupId);
    const trip = db.prepare('SELECT id FROM trips WHERE group_id = ?').get(groupId);
    if (group.name === name) return group.slug;
    const slug = trip
      ? uniqueTripSlug(name, trip.id, groupId)
      : createUniqueSlug(slugifyGroupName(name), (candidate) => (
        Boolean(db.prepare('SELECT 1 FROM groups WHERE slug = ? AND id != ?').get(candidate, groupId))
      ));
    db.prepare('UPDATE groups SET name = ?, slug = ? WHERE id = ?').run(name, slug, groupId);
    if (trip) {
      db.prepare('UPDATE trips SET name = ?, slug = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
        .run(name, slug, trip.id);
    }
    return slug;
  })();
}
