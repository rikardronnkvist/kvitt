import { t } from '../lib/i18n.js';

export default function TrippIcon({ size = 20 }) {
  const label = t('groupView.linkedTrip');
  return <img src="/tripp-icon.png" alt={label} title={label} width={size} height={size} className="shrink-0" />;
}
