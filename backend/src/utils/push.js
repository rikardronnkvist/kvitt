import { db } from '../db/database.js';
import { sendNotification } from './web-push.js';
import { getFrontendPublicOrigin, getTrippPublicOrigin } from './public-origin.js';

function getVapidDetails() {
  return {
    publicKey: process.env.VAPID_PUBLIC_KEY,
    privateKey: process.env.VAPID_PRIVATE_KEY,
    subject: `mailto:${process.env.VAPID_CONTACT_EMAIL || 'admin@example.com'}`,
  };
}

export function getSubscriptionsForUsers(userIds, app) {
  if (!userIds.length) return [];
  const placeholders = userIds.map(() => '?').join(', ');
  return db.prepare(
    `SELECT id, user_id, endpoint, p256dh, auth, app FROM push_subscriptions WHERE user_id IN (${placeholders}) AND app = ?`,
  ).all(...userIds, app);
}

export async function sendPushNotification(subscription, payload) {
  try {
    const origin = subscription.app === 'kvitt' ? getFrontendPublicOrigin()
      : subscription.app === 'tripp' ? getTrippPublicOrigin() : null;
    if (!origin) {
      console.error('[push] No public origin configured for subscription app:', subscription.app);
      return;
    }
    if (typeof payload.url !== 'string' || !payload.url.startsWith('/') || payload.url.startsWith('//')
      || payload.url.includes('\\')) {
      throw new Error('Push notification URL must be a relative path');
    }
    const url = new URL(payload.url, origin);
    if (url.origin !== origin) {
      throw new Error('Push notification URL does not match the subscription origin');
    }
    await sendNotification(
      { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
      JSON.stringify({ ...payload, url: url.href }),
      getVapidDetails(),
    );
  } catch (err) {
    if (err.statusCode === 410) {
      // subscription expired — remove it
      db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(subscription.endpoint);
    } else {
      console.error('[push] sendNotification failed:', err.statusCode ?? err.message);
    }
  }
}

export function isConfigured() {
  return Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}
