import { useEffect } from 'react';
import { t } from '../lib/i18n.js';

export function useTripTitle(name) {
  useEffect(() => {
    if (!name) return undefined;
    document.title = `${t('app.name')} | ${name}`;
    return () => { document.title = t('app.name'); };
  }, [name]);
}
