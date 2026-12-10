import tripRoutes from './trips.js';
import tripInviteRoutes from './trip-invites.js';
import { isTrippEnabled } from '../utils/settings.js';

// Tripp is optional: without TRIPP_ENABLED its routes are not mounted and Kvitt behaves as before.
export function mountTrippRoutes(app, ...middleware) {
  if (!isTrippEnabled()) {
    return false;
  }
  app.use('/api/trips', ...middleware, tripRoutes);
  app.use('/api/trip-invites', ...middleware, tripInviteRoutes);
  return true;
}
