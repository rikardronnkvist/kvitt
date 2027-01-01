import { db } from '../db/database.js';
import { getFrontendPublicOrigin } from './public-origin.js';
import { getRegistrationAccessToken } from './settings.js';

// The link grants account creation, so it is only offered for the startup log while no admin exists.
// After that, admins find it on the admin page.
export function getSetupRegistrationUrl() {
  const token = getRegistrationAccessToken();
  if (!token || db.prepare('SELECT 1 FROM users WHERE is_admin = 1 LIMIT 1').get()) return null;
  return `${getFrontendPublicOrigin()}/register?${encodeURIComponent(token)}`;
}
