import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus, X } from 'lucide-react';
import { post } from '../api/client.js';
import DateRangeFields from '../components/DateRangeFields.jsx';
import ErrorText from '../components/ErrorText.jsx';
import { t } from '../lib/i18n.js';

const emptyRange = () => ({ key: crypto.randomUUID(), start_date: '', end_date: '', note: '' });

export default function NewTrip() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', area: '', description: '', response_deadline: '' });
  const [options, setOptions] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const update = (key) => (event) => setForm({ ...form, [key]: event.target.value });

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const trip = await post('/api/trips', {
        name: form.name,
        area: form.area || null,
        description: form.description || null,
        response_deadline: form.response_deadline || null,
        date_options: options.map(({ start_date, end_date, note }) => ({ start_date, end_date, note: note || null })),
      });
      navigate(`/trips/${trip.id}`, { replace: true });
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="m-0 text-2xl font-bold text-brand">{t('newTrip.title')}</h1>
        <Link to="/" className="text-sm text-secondary">{t('common.cancel')}</Link>
      </div>

      <label className="flex flex-col gap-1 text-sm font-semibold" htmlFor="trip-name">
        {t('newTrip.name')}
        <input id="trip-name" className="field font-normal" required maxLength={80} placeholder={t('newTrip.namePlaceholder')} value={form.name} onChange={update('name')} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-semibold" htmlFor="trip-area">
        {t('newTrip.area')}
        <input id="trip-area" className="field font-normal" maxLength={120} placeholder={t('newTrip.areaPlaceholder')} value={form.area} onChange={update('area')} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-semibold" htmlFor="trip-description">
        {t('newTrip.description')}
        <textarea id="trip-description" className="field font-normal" rows={3} maxLength={1000} placeholder={t('newTrip.descriptionPlaceholder')} value={form.description} onChange={update('description')} />
      </label>

      <section className="flex flex-col gap-2">
        <h2 className="m-0 text-sm font-semibold">{t('newTrip.dates')}</h2>
        <p className="m-0 text-xs text-secondary">{t('newTrip.datesHint')}</p>
        {options.map((option, index) => (
          <div key={option.key} className="card relative p-3 pr-12">
            <DateRangeFields
              idPrefix={`option-${option.key}`}
              value={option}
              onChange={(next) => setOptions(options.map((entry, i) => (i === index ? next : entry)))}
            />
            <button
              type="button"
              aria-label={t('common.remove')}
              className="absolute right-1 top-1 flex h-11 w-11 items-center justify-center text-secondary"
              onClick={() => setOptions(options.filter((_, i) => i !== index))}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        ))}
        <button type="button" className="btn-secondary flex items-center justify-center gap-1" onClick={() => setOptions([...options, emptyRange()])}>
          <Plus size={16} aria-hidden="true" />{t('newTrip.addDate')}
        </button>
        {options.length > 0 && (
          <label className="mt-2 flex flex-col gap-1 text-sm font-semibold" htmlFor="trip-deadline">
            {t('newTrip.deadline')}
            <input id="trip-deadline" className="field font-normal" type="date" value={form.response_deadline} onChange={update('response_deadline')} />
          </label>
        )}
      </section>

      <ErrorText message={error} />
      <button type="submit" className="btn-primary" disabled={saving}>{saving ? t('common.loading') : t('newTrip.create')}</button>
    </form>
  );
}
