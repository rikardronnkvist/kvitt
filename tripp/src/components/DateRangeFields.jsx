import { t } from '../lib/i18n.js';

export default function DateRangeFields({ value, onChange, idPrefix, withNote = true }) {
  const update = (key) => (event) => onChange({ ...value, [key]: event.target.value });
  return (
    <div className="grid grid-cols-2 gap-2">
      <label className="flex flex-col gap-1 text-xs text-secondary" htmlFor={`${idPrefix}-start`}>
        {t('newTrip.from')}
        <input id={`${idPrefix}-start`} className="field" type="date" required value={value.start_date} onChange={update('start_date')} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-secondary" htmlFor={`${idPrefix}-end`}>
        {t('newTrip.to')}
        <input id={`${idPrefix}-end`} className="field" type="date" required min={value.start_date || undefined} value={value.end_date} onChange={update('end_date')} />
      </label>
      {withNote && (
        <label className="col-span-2 flex flex-col gap-1 text-xs text-secondary" htmlFor={`${idPrefix}-note`}>
          {t('newTrip.note')}
          <input id={`${idPrefix}-note`} className="field" maxLength={80} placeholder={t('newTrip.notePlaceholder')} value={value.note || ''} onChange={update('note')} />
        </label>
      )}
    </div>
  );
}
