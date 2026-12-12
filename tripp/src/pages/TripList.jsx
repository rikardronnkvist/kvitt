import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarDays, Users } from 'lucide-react';
import { get } from '../api/client.js';
import ErrorText from '../components/ErrorText.jsx';
import { formatRange } from '../lib/format.js';
import { t } from '../lib/i18n.js';
import { getTripTheme } from '../lib/tripTheme.js';

export function TripRow({ trip }) {
  const dates = trip.start_date
    ? formatRange(trip.start_date, trip.end_date)
    : trip.date_option_count === 1 && trip.proposal_start_date && trip.proposal_end_date
      ? formatRange(trip.proposal_start_date, trip.proposal_end_date)
      : t('trips.datesOpen');
  const theme = getTripTheme(trip);
  const isArchived = Boolean(trip.archived_at);
  const isProposal = !isArchived && trip.status === 'proposal';
  const secondaryClass = isArchived ? 'text-gray-300' : 'text-secondary';
  const borderColor = isArchived ? '#4b5563' : theme.borderSoft;
  return (
    <Link to={`/trips/${encodeURIComponent(trip.slug)}`} className="card flex h-full flex-col gap-5 overflow-hidden text-left shadow-[var(--shadow-soft)] transition hover:-translate-y-0.5" style={{ color: isArchived ? '#f3f4f6' : 'var(--text)', background: isArchived ? '#374151' : theme.bgSoft, borderColor }}>
      <div className="h-1.5 w-full" style={{ background: isArchived ? '#6b7280' : theme.base }} />
      <div className="flex flex-1 flex-col gap-5 px-5 pb-5">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-2">
            {isArchived ? (
              <span className="inline-flex items-center rounded-full border border-[#6b7280] bg-[#4b5563] px-2.5 py-0.5 text-xs font-medium text-[#f3f4f6]">{t('trip.archivedStatus')}</span>
            ) : isProposal ? (
              <span className="inline-flex items-center rounded-full border border-[var(--border)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-medium text-brand">{t('trips.statusProposal')}</span>
            ) : null}
            <div>
              <h3 className="m-0 truncate text-lg font-semibold">{trip.name}</h3>
              <p className={`mt-1 flex items-center gap-2 text-sm ${secondaryClass}`}>
                <Users size={16} aria-hidden="true" />{t('trips.participants', { count: trip.participant_count })}
              </p>
              {trip.area && <p className={`mt-1 text-sm ${secondaryClass}`}>{trip.area}</p>}
            </div>
          </div>
          <ArrowRight size={16} className={`shrink-0 ${secondaryClass}`} aria-hidden="true" />
        </div>
        <div className="mt-auto border-t pt-4" style={{ borderColor }}>
          <p className={`m-0 text-xs uppercase tracking-[0.08em] ${secondaryClass}`}>{t('trips.dateLabel')}</p>
          <p className="mt-2 flex items-center gap-2 text-sm font-semibold">
            <CalendarDays size={16} aria-hidden="true" />{dates}
          </p>
          {trip.my_unanswered_count > 0 && (
            <p className={`mt-2 text-sm font-semibold ${isArchived ? secondaryClass : 'text-accent'}`}>{t('trips.unanswered', { count: trip.my_unanswered_count })}</p>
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
      <ErrorText message={error} />
      {trips === null && !error && <p className="text-secondary">{t('common.loading')}</p>}
      {trips?.length === 0 && <p className="card p-5 text-secondary">{t('trips.empty')}</p>}
      {[confirmed, proposals, archived].map((group, index) => group.length > 0 && (
        <div key={index} className="grid gap-4 md:grid-cols-2">
          {group.map((trip) => <TripRow key={trip.id} trip={trip} />)}
        </div>
      ))}
    </div>
  );
}
