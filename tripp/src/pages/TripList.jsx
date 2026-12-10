import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, ChevronRight, Plus, Users } from 'lucide-react';
import { get } from '../api/client.js';
import ErrorText from '../components/ErrorText.jsx';
import { formatRange } from '../lib/format.js';
import { t } from '../lib/i18n.js';

function TripRow({ trip }) {
  const dates = trip.start_date ? formatRange(trip.start_date, trip.end_date) : t('trips.datesOpen');
  return (
    <Link to={`/trips/${trip.id}`} className="card flex items-center gap-3 p-4" style={{ color: 'var(--text)' }}>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate font-semibold">{trip.name}</span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-secondary">
          {trip.area && <span>{trip.area}</span>}
          <span className="flex items-center gap-1"><CalendarDays size={14} aria-hidden="true" />{dates}</span>
          <span className="flex items-center gap-1"><Users size={14} aria-hidden="true" />{t('trips.participants', { count: trip.participant_count })}</span>
        </span>
        {trip.my_unanswered_count > 0 && (
          <span className="text-sm font-semibold text-accent">{t('trips.unanswered', { count: trip.my_unanswered_count })}</span>
        )}
      </div>
      <ChevronRight size={18} className="text-secondary" aria-hidden="true" />
    </Link>
  );
}

export default function TripList() {
  const [trips, setTrips] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    get('/api/trips').then(setTrips).catch((err) => setError(err.message));
  }, []);

  const proposals = trips?.filter((trip) => trip.status === 'proposal') ?? [];
  const confirmed = trips?.filter((trip) => trip.status === 'confirmed') ?? [];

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
          {proposals.map((trip) => <TripRow key={trip.id} trip={trip} />)}
        </section>
      )}
      {confirmed.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="m-0 text-sm font-semibold uppercase tracking-wide text-secondary">{t('trips.confirmed')}</h2>
          {confirmed.map((trip) => <TripRow key={trip.id} trip={trip} />)}
        </section>
      )}
    </div>
  );
}
