import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarDays, Plus, Users } from 'lucide-react';
import { get } from '../api/client.js';
import ErrorText from '../components/ErrorText.jsx';
import { formatRange } from '../lib/format.js';
import { t } from '../lib/i18n.js';
import { getTripTheme } from '../lib/tripTheme.js';

function TripRow({ trip }) {
  const dates = trip.start_date
    ? formatRange(trip.start_date, trip.end_date)
    : trip.date_option_count === 1 && trip.proposal_start_date && trip.proposal_end_date
      ? formatRange(trip.proposal_start_date, trip.proposal_end_date)
      : t('trips.datesOpen');
  const theme = getTripTheme(trip);
  return (
    <Link to={`/trips/${encodeURIComponent(trip.slug)}`} className="card flex h-full flex-col gap-5 overflow-hidden text-left shadow-[var(--shadow-soft)] transition hover:-translate-y-0.5" style={{ color: 'var(--text)', background: theme.bgSoft, borderColor: theme.borderSoft }}>
      <div className="h-1.5 w-full" style={{ background: theme.base }} />
      <div className="flex flex-1 flex-col gap-5 px-5 pb-5">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="m-0 truncate text-lg font-semibold">{trip.name}</h3>
            <p className="mt-1 flex items-center gap-2 text-sm text-secondary">
              <Users size={16} aria-hidden="true" />{t('trips.participants', { count: trip.participant_count })}
            </p>
            {trip.area && <p className="mt-1 text-sm text-secondary">{trip.area}</p>}
          </div>
          <ArrowRight size={16} className="shrink-0 text-secondary" aria-hidden="true" />
        </div>
        <div className="mt-auto border-t pt-4" style={{ borderColor: theme.borderSoft }}>
          <p className="m-0 text-xs uppercase tracking-[0.08em] text-secondary">{t('trips.dateLabel')}</p>
          <p className="mt-2 flex items-center gap-2 text-sm font-semibold">
            <CalendarDays size={16} aria-hidden="true" />{dates}
          </p>
          {trip.my_unanswered_count > 0 && (
            <p className="mt-2 text-sm font-semibold text-accent">{t('trips.unanswered', { count: trip.my_unanswered_count })}</p>
          )}
        </div>
      </div>
    </Link>
  );
}

export default function TripList() {
  const [trips, setTrips] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const result = await get('/api/trips');
        if (active) {
          setTrips(result);
          setError('');
        }
      } catch (err) {
        if (active) setError(err.message);
      }
    };
    const onVisibilityChange = () => { void refresh(); };
    void refresh();
    const timer = window.setInterval(refresh, 20_000);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  const proposals = trips?.filter((trip) => !trip.archived_at && trip.status === 'proposal') ?? [];
  const confirmed = trips?.filter((trip) => !trip.archived_at && trip.status === 'confirmed') ?? [];
  const archived = trips?.filter((trip) => trip.archived_at) ?? [];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <h1 className="m-0 text-2xl font-bold text-brand">{t('trips.title')}</h1>
        <Link to="/trips/new" className="btn-primary flex items-center gap-1 text-sm">
          <Plus size={16} aria-hidden="true" />{t('trips.newProposal')}
        </Link>
      </div>
      <ErrorText message={error} />
      {trips === null && !error && <p className="text-secondary">{t('common.loading')}</p>}
      {trips?.length === 0 && <p className="card p-5 text-secondary">{t('trips.empty')}</p>}
      {proposals.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="m-0 text-sm font-semibold uppercase tracking-wide text-secondary">{t('trips.proposals')}</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {proposals.map((trip) => <TripRow key={trip.id} trip={trip} />)}
          </div>
        </section>
      )}
      {confirmed.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="m-0 text-sm font-semibold uppercase tracking-wide text-secondary">{t('trips.confirmed')}</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {confirmed.map((trip) => <TripRow key={trip.id} trip={trip} />)}
          </div>
        </section>
      )}
      {archived.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="m-0 text-sm font-semibold uppercase tracking-wide text-secondary">{t('trips.archived')}</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {archived.map((trip) => <TripRow key={trip.id} trip={trip} />)}
          </div>
        </section>
      )}
    </div>
  );
}
