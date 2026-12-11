import { t } from './i18n.js';

export function resolveTagline(runtimeTagline, buildTagline) {
  return runtimeTagline || buildTagline || t('app.headerTagline');
}

export function getTagline() {
  return resolveTagline(window.__trippConfig?.tagline, import.meta.env.VITE_TAGLINE);
}
