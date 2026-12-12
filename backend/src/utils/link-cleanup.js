import { db } from '../db/database.js';

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
const expiredCondition = "datetime(expires_at) IS NULL OR datetime(expires_at) <= datetime('now')";

export function cleanupInvalidLinks() {
  return db.transaction(() => ({
    groupInvites: db.prepare(`DELETE FROM group_invites WHERE ${expiredCondition}`).run().changes,
    tripInvites: db.prepare(`DELETE FROM trip_invites WHERE ${expiredCondition}`).run().changes,
    recoveryLinks: db.prepare(`DELETE FROM user_recovery_tokens WHERE used_at IS NOT NULL OR ${expiredCondition}`).run().changes,
  }))();
}

export function startLinkCleanup() {
  const runCleanup = () => {
    try {
      const removed = cleanupInvalidLinks();
      if (Object.values(removed).some((count) => count > 0)) {
        console.info('Invalid links removed', removed);
      }
    } catch (error) {
      console.error('Invalid link cleanup failed', error);
    }
  };

  runCleanup();
  const timer = setInterval(runCleanup, CLEANUP_INTERVAL_MS);
  timer.unref();
  return timer;
}
