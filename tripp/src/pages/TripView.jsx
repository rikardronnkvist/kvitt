import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Archive, CalendarDays, Check, CloudSun, Copy, ExternalLink, GripVertical, LayoutDashboard, ListChecks, MapPin, Pencil, Plus, RotateCcw, SendHorizontal, Settings, Share2, Star, Trash2, Wallet, X } from 'lucide-react';
import { del, get, patch, post, put } from '../api/client.js';
import AnswerButtons from '../components/AnswerButtons.jsx';
import Avatar from '../components/Avatar.jsx';
import DateRangeFields from '../components/DateRangeFields.jsx';
import ErrorText from '../components/ErrorText.jsx';
import KvittBalancePanel from '../components/KvittBalancePanel.jsx';
import KvittTransactions from '../components/KvittTransactions.jsx';
import MarkdownText from '../components/MarkdownText.jsx';
import TripNotes from '../components/TripNotes.jsx';
import TripLists from '../components/TripLists.jsx';
import WeatherForecast from '../components/WeatherForecast.jsx';
import { formatRange, formatRangeDetail } from '../lib/format.js';
import { getCurrentUserId } from '../lib/session.js';
import { t } from '../lib/i18n.js';
import { getTripTheme, TRIP_THEMES } from '../lib/tripTheme.js';
import { getOverviewWeatherPlace, groupWeatherPlaces, MAX_WEATHER_PLACES } from '../lib/weatherPlaces.js';

const answerLabels = { yes: t('trip.answers.yes'), maybe: t('trip.answers.maybe'), no: t('trip.answers.no') };
const interestLabels = { yes: t('trip.interest.yes'), maybe: t('trip.interest.maybe'), no: t('trip.interest.no') };
const answerColor = { yes: 'var(--yes)', maybe: 'var(--maybe)', no: 'var(--no)' };
const placeNames = new Intl.ListFormat('sv-SE', { style: 'long', type: 'conjunction' });
const tripViews = [
  { id: 'overview', label: 'trip.overview', Icon: LayoutDashboard },
  { id: 'lists', label: 'trip.lists', Icon: ListChecks },
  { id: 'places', label: 'trip.places', Icon: MapPin },
  { id: 'weather', label: 'trip.weather', Icon: CloudSun },
  { id: 'kvitt', label: 'account.kvittLink', Icon: Wallet },
  { id: 'settings', label: 'trip.settings', Icon: Settings },
];
const isTripViewDisabled = (id, isProposal, notInterested, isWeatherDisabled) => (id === 'weather' && isWeatherDisabled)
  || (isProposal && (id === 'kvitt' || (notInterested && ['lists', 'places', 'weather'].includes(id))));

export function TripBottomNav({ activeView, isProposal, notInterested, isWeatherDisabled, canAccessSettings, onSelect, composerRef }) {
  return (
    <div className="trip-bottom-bar trip-content-theme">
      <div ref={composerRef} />
      <nav className="trip-bottom-nav" aria-label={t('trip.navigation')}>
        <div className="trip-bottom-nav-grid">
          {tripViews.filter(({ id }) => id !== 'settings' || canAccessSettings).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              className="trip-bottom-nav-item"
              disabled={isTripViewDisabled(id, isProposal, notInterested, isWeatherDisabled)}
              aria-current={activeView === id ? 'page' : undefined}
              onClick={() => onSelect(id)}
            >
              <Icon size={20} aria-hidden="true" />
              {t(label)}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}

function Section({ title, children }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="m-0 text-sm font-semibold uppercase tracking-wide text-secondary">{title}</h2>
      {children}
    </section>
  );
}

function TripSummaryDetails({ trip }) {
  const isProposal = trip.status === 'proposal';
  return (
    <section className="grid gap-4 md:grid-cols-[minmax(0,1.2fr)_minmax(18rem,0.8fr)]" aria-label={t('trip.details')}>
      <section className="trip-summary-panel rounded-[1.75rem] border p-4">
        <h2 className="m-0 text-sm font-semibold uppercase tracking-wide text-secondary">{t('trip.participantsTitle')}</h2>
        <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
          {[...trip.participants].sort((a, b) => a.full_name.localeCompare(b.full_name, 'sv-SE')).map((person) => (
            <li key={person.id} className="flex min-w-0 items-center gap-2">
              <Avatar person={person} size={24} />
              <span className="min-w-0 flex-1 break-words text-sm font-semibold">{person.full_name}</span>
              {isProposal && (
                <span className="shrink-0 text-xs" style={{ color: answerColor[person.interest] || 'var(--text-secondary)' }}>
                  {person.interest ? interestLabels[person.interest] : t('trip.noInterestAnswer')}
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>
      <section className="trip-summary-panel rounded-lg border p-4">
        <h2 className="m-0 text-sm font-semibold uppercase tracking-wide text-secondary">
          {isProposal ? t('trips.dateLabel') : t('trip.confirmedTitle')}
        </h2>
        <p className="m-0 mt-3 flex items-start gap-2 text-sm font-semibold">
          <CalendarDays size={18} className="shrink-0" aria-hidden="true" />
          {isProposal
            ? trip.date_options.length === 1
              ? `${formatRange(trip.date_options[0].start_date, trip.date_options[0].end_date)} · ${formatRangeDetail(trip.date_options[0].start_date, trip.date_options[0].end_date)}`
              : t('trips.datesOpen')
            : `${formatRange(trip.start_date, trip.end_date)} · ${formatRangeDetail(trip.start_date, trip.end_date)}`}
        </p>
      </section>
    </section>
  );
}

function DateOptionCard({ option, best, people, isAdmin, onVote, onRemove, busy, notInterested }) {
  const voters = option.votes
    .map((vote) => ({ ...vote, person: people.get(vote.user_id) }))
    .filter((vote) => vote.person);
  return (
    <div className={`card flex flex-col gap-3 p-4 ${notInterested ? 'opacity-50' : ''}`} style={best ? { borderColor: 'var(--highlight)', borderWidth: 2 } : undefined}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-semibold">{formatRange(option.start_date, option.end_date)}</div>
          <div className="text-xs text-secondary">
            {formatRangeDetail(option.start_date, option.end_date)}{option.note ? ` · ${option.note}` : ''}
          </div>
        </div>
        <div className="flex items-center gap-1">
          {best && (
            <span className="whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold" style={{ background: 'var(--highlight)', color: 'var(--on-highlight)' }}>
              {t('trip.best')}
            </span>
          )}
          {isAdmin && (
            <button type="button" aria-label={t('common.remove')} className="flex h-9 w-9 items-center justify-center text-secondary" onClick={onRemove} disabled={busy}>
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      {onVote && <div className="text-xs text-secondary">{t('trip.counts', option.counts)}</div>}
      {onVote && (
        <AnswerButtons
          label={formatRange(option.start_date, option.end_date)}
          value={option.my_answer}
          labels={answerLabels}
          disabled={busy || notInterested}
          onChange={onVote}
          renderAnswerDetails={(answer) => {
            const matchingVoters = voters.filter((vote) => vote.answer === answer);
            return matchingVoters.length > 0 && (
              <ul aria-label={answerLabels[answer]} className="m-0 flex list-none flex-col gap-1 p-0">
                {matchingVoters.map((vote) => (
                  <li key={vote.user_id} className="flex min-w-0 items-start gap-1 text-xs" style={{ color: answerColor[answer] }}>
                    <span className="shrink-0"><Avatar person={vote.person} size={20} /></span>
                    <span className="min-w-0 break-words">{vote.person.full_name}</span>
                  </li>
                ))}
              </ul>
            );
          }}
        />
      )}
    </div>
  );
}

function InviteCard({ trip, onCreate, busy }) {
  const [copied, setCopied] = useState(false);
  const url = trip.invite ? (trip.invite.url || `${window.location.origin}/join/${trip.invite.token}`) : null;

  const copy = async () => {
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  const share = () => navigator.share({ title: trip.name, text: t('trip.shareText', { name: trip.name }), url }).catch(() => {});

  return (
    <div className="card flex flex-col gap-3 p-4">
      <p className="m-0 text-sm text-secondary">{t('trip.inviteHint')}</p>
      {url ? (
        <>
          <input className="field text-sm" readOnly value={url} aria-label={t('trip.inviteTitle')} onFocus={(event) => event.target.select()} />
          <div className="flex gap-2">
            <button type="button" className="btn-secondary flex flex-1 items-center justify-center gap-1" onClick={copy}>
              {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
              {copied ? t('trip.copied') : t('trip.copy')}
            </button>
            {typeof navigator.share === 'function' && (
              <button type="button" className="btn-secondary flex flex-1 items-center justify-center gap-1" onClick={share}>
                <Share2 size={16} aria-hidden="true" />{t('trip.share')}
              </button>
            )}
          </div>
        </>
      ) : (
        <button type="button" className="btn-primary" onClick={onCreate} disabled={busy}>{t('trip.createInvite')}</button>
      )}
    </div>
  );
}

function ConfirmCard({ trip, bestOptionId, onConfirm, busy }) {
  const [choice, setChoice] = useState(bestOptionId ? String(bestOptionId) : trip.date_options.length === 1 ? String(trip.date_options[0].id) : 'custom');
  const [custom, setCustom] = useState({ start_date: '', end_date: '' });
  const [dateError, setDateError] = useState('');
  const [selected, setSelected] = useState(() => new Set(trip.participants
    .filter((person) => person.interest !== 'no' || person.id === getCurrentUserId())
    .map((person) => person.id)));

  const toggle = (id) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    setSelected(next);
  };

  const submit = (event) => {
    event.preventDefault();
    if (choice === 'custom' && (!custom.start_date || !custom.end_date)) {
      setDateError(t('newTrip.dateRangeRequired'));
      return;
    }
    setDateError('');
    const dates = choice === 'custom' ? custom : { option_id: Number(choice) };
    onConfirm({ ...dates, participant_ids: [...selected] });
  };

  return (
    <form onSubmit={submit} className="card flex flex-col gap-4 p-4">
      <p className="m-0 text-sm text-secondary">{t('trip.confirmHint')}</p>
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="mb-1 text-sm font-semibold">{t('trip.confirmDates')}</legend>
        {trip.date_options.map((option) => (
          <label key={option.id} className="flex min-h-11 items-center gap-2 text-sm">
            <input type="radio" name="confirm-date" value={option.id} checked={choice === String(option.id)} onChange={(event) => setChoice(event.target.value)} />
            {formatRange(option.start_date, option.end_date)}
            {trip.date_options.length > 1 && <span className="text-xs text-secondary">{t('trip.counts', option.counts)}</span>}
          </label>
        ))}
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="radio" name="confirm-date" value="custom" checked={choice === 'custom'} onChange={(event) => setChoice(event.target.value)} />
          {t('trip.customDates')}
        </label>
        {choice === 'custom' && <DateRangeFields idPrefix="confirm" value={custom} onChange={setCustom} withNote={false} />}
      </fieldset>
      <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
        <legend className="mb-1 text-sm font-semibold">{t('trip.confirmParticipants')}</legend>
        {trip.participants.map((person) => (
          <label key={person.id} className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={selected.has(person.id)} onChange={() => toggle(person.id)} />
            <Avatar person={person} size={24} />
            {person.full_name}
            {person.interest && <span className="text-xs" style={{ color: answerColor[person.interest] }}>{interestLabels[person.interest]}</span>}
          </label>
        ))}
      </fieldset>
      <ErrorText message={dateError} />
      <button type="submit" className="btn-primary" disabled={busy || selected.size === 0}>{t('trip.confirmButton')}</button>
    </form>
  );
}

export function PlaceWeatherIcon({ showWeather, name, onOpenWeather }) {
  if (!showWeather) return null;
  const label = t('trip.placeOpenWeather', { name });
  return (
    <button type="button" className="flex h-11 w-11 items-center justify-center text-[var(--weather-sun)] disabled:cursor-not-allowed disabled:opacity-40" aria-label={label} title={label} disabled={!onOpenWeather} onClick={onOpenWeather}>
      <CloudSun size={18} aria-hidden="true" />
    </button>
  );
}

export function MainDestinationIcon({ isMain }) {
  if (!isMain) return null;
  return <span className="flex h-11 w-11 shrink-0 items-center justify-center text-[var(--accent)]" role="img" aria-label={t('trip.mainDestination')} title={t('trip.mainDestination')}><Star size={17} fill="currentColor" aria-hidden="true" /></span>;
}

export function PlaceOptions({ draft, isCurrentMain, weatherCount, totalWeatherCount, onChange }) {
  return (
    <div className="flex flex-col gap-2">
      <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
        <input type="checkbox" className="h-5 w-5" checked={draft.show_weather}
          disabled={!draft.show_weather && weatherCount >= MAX_WEATHER_PLACES}
          aria-describedby={totalWeatherCount >= MAX_WEATHER_PLACES ? 'place-weather-limit' : undefined}
          onChange={(event) => onChange({ ...draft, show_weather: event.target.checked })} />
        {t('trip.placeShowWeather')}
      </label>
      {totalWeatherCount >= MAX_WEATHER_PLACES && (
        <p id="place-weather-limit" className="m-0 rounded-lg border border-[var(--maybe)] bg-[var(--maybe-soft)] px-3 py-2 text-sm font-semibold text-[var(--maybe)]">{t('trip.placeWeatherLimit')}</p>
      )}
      <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
        <input type="checkbox" className="h-5 w-5" checked={draft.is_main} disabled={isCurrentMain}
          aria-describedby={isCurrentMain ? 'place-main-hint' : undefined}
          onChange={(event) => onChange({ ...draft, is_main: event.target.checked })} />
        {t('trip.mainDestination')}
      </label>
      {isCurrentMain && <p id="place-main-hint" className="m-0 text-xs text-secondary">{t('trip.mainDestinationHint')}</p>}
    </div>
  );
}

export async function sharePlace(place, shareNavigator = navigator) {
  const url = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.lat},${place.lng}`)}`;
  if (typeof shareNavigator.share === 'function') {
    try {
      await shareNavigator.share({ title: place.name, text: place.name, url });
      return 'shared';
    } catch (error) {
      if (error?.name === 'AbortError') return 'cancelled';
      throw error;
    }
  }
  if (typeof shareNavigator.clipboard?.writeText !== 'function') throw new Error('Clipboard unavailable');
  await shareNavigator.clipboard.writeText(url);
  return 'copied';
}

function SortablePlace({ place, readOnly, busy, children }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: place.id, disabled: readOnly || busy });
  const dragHandle = !readOnly && (
    <button ref={setActivatorNodeRef} type="button" disabled={busy} className="flex h-11 w-9 shrink-0 touch-none cursor-grab items-center justify-center text-secondary active:cursor-grabbing"
      {...attributes} {...listeners} aria-label={t('trip.placeDragHandle', { name: place.name })}>
      <GripVertical size={20} aria-hidden="true" />
    </button>
  );
  return (
    <article ref={setNodeRef} style={{
      transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.6 : undefined,
      position: 'relative', zIndex: isDragging ? 1 : undefined,
      borderColor: place.is_main ? 'var(--trip-color)' : undefined,
      background: place.is_main ? 'color-mix(in srgb, var(--trip-color) 8%, var(--surface))' : undefined,
    }} className="card grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1 gap-y-1 p-2 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
      {children(dragHandle)}
    </article>
  );
}

export function PlacesView({ trip, base, busy, onBusyChange, onError, onOpenWeather }) {
  const readOnly = !trip.can_edit_notes;
  const [places, setPlaces] = useState(null);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [resolveInput, setResolveInput] = useState('');
  const [resolveError, setResolveError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [resolving, setResolving] = useState(false);
  const [sharingPlaceId, setSharingPlaceId] = useState(null);
  const [copiedPlaceId, setCopiedPlaceId] = useState(null);
  const resolveRequest = useRef(0);
  const [draft, setDraft] = useState({
    name: '',
    lat: '',
    lng: '',
    url: '',
    notes: '',
    show_weather: false,
    is_main: false,
  });
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const load = async () => {
    setLoading(true);
    try {
      setPlaces(await get(`${base}/places`));
    } catch (err) {
      setPlaces([]);
      onError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [base]);

  const reset = () => {
    resolveRequest.current += 1;
    setResolveInput('');
    setResolveError('');
    setSaveError('');
    setResolving(false);
    setEditingId(null);
    setFormOpen(false);
    setDraft({ name: '', lat: '', lng: '', url: '', notes: '', show_weather: false, is_main: false });
  };

  const edit = (place) => {
    resolveRequest.current += 1;
    setResolveInput('');
    setResolveError('');
    setSaveError('');
    setResolving(false);
    setEditingId(place.id);
    setFormOpen(true);
    setDraft({
      name: place.name,
      lat: String(place.lat),
      lng: String(place.lng),
      url: place.url ?? '',
      notes: place.notes ?? '',
      show_weather: place.show_weather,
      is_main: place.is_main,
    });
  };

  const resolve = async (input) => {
    const requestId = ++resolveRequest.current;
    const previous = draft;
    setResolving(true);
    setResolveError('');
    try {
      const result = await post(`${base}/places/resolve`, { input });
      if (requestId !== resolveRequest.current) return;
      setDraft((current) => ({
        ...current,
        name: result.name !== undefined && current.name === previous.name ? result.name : current.name,
        lat: current.lat === previous.lat ? String(result.lat) : current.lat,
        lng: current.lng === previous.lng ? String(result.lng) : current.lng,
        url: result.url !== undefined && current.url === previous.url ? result.url : current.url,
      }));
    } catch (err) {
      if (requestId === resolveRequest.current) setResolveError(err.message);
    } finally {
      if (requestId === resolveRequest.current) setResolving(false);
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    onBusyChange(true);
    onError('');
    setSaveError('');
    try {
      const original = places.find((place) => place.id === editingId);
      const body = {
        name: draft.name.trim(),
        lat: Number(draft.lat),
        lng: Number(draft.lng),
        url: draft.url.trim() || null,
        notes: draft.notes.trim() ? draft.notes : null,
        ...(original && draft.show_weather !== original.show_weather ? { show_weather: draft.show_weather } : {}),
        ...(original && draft.is_main && !original.is_main ? { is_main: true } : {}),
      };
      if (editingId) await patch(`${base}/places/${editingId}`, body);
      else await post(`${base}/places`, body);
      reset();
      await load();
    } catch (err) {
      setSaveError(err.message);
    } finally {
      onBusyChange(false);
    }
  };

  const remove = async (place) => {
    if (!window.confirm(t('trip.placeRemoveConfirm'))) return;
    onBusyChange(true);
    onError('');
    try {
      await del(`${base}/places/${place.id}`);
      if (editingId === place.id) reset();
      await load();
    } catch (err) {
      onError(err.message);
    } finally {
      onBusyChange(false);
    }
  };

  const share = async (place) => {
    setSharingPlaceId(place.id);
    setCopiedPlaceId(null);
    onError('');
    try {
      if (await sharePlace(place) === 'copied') setCopiedPlaceId(place.id);
    } catch {
      onError(t('trip.placeShareFailed'));
    } finally {
      setSharingPlaceId(null);
    }
  };

  const reorder = async ({ active, over }) => {
    if (!over || active.id === over.id || busy) return;
    const from = places.findIndex((place) => place.id === active.id);
    const to = places.findIndex((place) => place.id === over.id);
    if (from < 0 || to < 0) return;
    const original = places;
    const next = arrayMove(places, from, to);
    setPlaces(next);
    onBusyChange(true);
    onError('');
    try {
      setPlaces(await put(`${base}/places/order`, { place_ids: next.map((place) => place.id) }));
    } catch (err) {
      setPlaces(original);
      onError(err.message);
      if (err.status === 409) await load();
    } finally {
      onBusyChange(false);
    }
  };

  if (loading) return <p className="m-0 text-sm text-secondary">{t('common.loading')}</p>;

  const placeForm = (
    <form className={editingId ? 'flex flex-col gap-3' : 'card flex flex-col gap-3 p-4'} onSubmit={submit}>
      <h2 className="m-0 text-base font-semibold">{editingId ? t('trip.placeEdit') : t('trip.placeAdd')}</h2>
      <label className="flex flex-col gap-1 text-sm font-semibold" htmlFor="place-resolve">
        {t('trip.placeResolve')}
        <input id="place-resolve" className="field" value={resolveInput} placeholder={t('trip.placeResolvePlaceholder')} onChange={(event) => {
          resolveRequest.current += 1;
          setResolving(false);
          setResolveError('');
          setResolveInput(event.target.value);
        }} onPaste={(event) => {
          event.preventDefault();
          const input = event.clipboardData.getData('text');
          setResolveInput(input);
          void resolve(input);
        }} />
      </label>
      <button type="button" className="btn-secondary" disabled={resolving || !resolveInput.trim()} onClick={() => void resolve(resolveInput)}>{t('trip.placeResolveAction')}</button>
      <ErrorText message={resolveError} />
      <label className="flex flex-col gap-1 text-sm font-semibold" htmlFor="place-name">
        {t('trip.placeName')}
        <input id="place-name" className="field" required maxLength={80} value={draft.name} placeholder={t('trip.placeNamePlaceholder')} onChange={(event) => setDraft((value) => ({ ...value, name: event.target.value }))} />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm font-semibold" htmlFor="place-lat">
          {t('trip.placeLat')}
          <input id="place-lat" className="field" type="number" required min="-90" max="90" step="any" value={draft.lat} onChange={(event) => setDraft((value) => ({ ...value, lat: event.target.value }))} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-semibold" htmlFor="place-lng">
          {t('trip.placeLng')}
          <input id="place-lng" className="field" type="number" required min="-180" max="180" step="any" value={draft.lng} onChange={(event) => setDraft((value) => ({ ...value, lng: event.target.value }))} />
        </label>
      </div>
      <label className="flex flex-col gap-1 text-sm font-semibold" htmlFor="place-url">
        {t('trip.placeUrl')}
        <input id="place-url" className="field" type="url" value={draft.url} onChange={(event) => setDraft((value) => ({ ...value, url: event.target.value }))} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-semibold" htmlFor="place-notes">
        {t('trip.placeNotes')}
        <span className="text-xs font-normal text-secondary">{t('trip.markdownHint')}</span>
        <textarea id="place-notes" className="field" rows={3} maxLength={500} value={draft.notes} onChange={(event) => setDraft((value) => ({ ...value, notes: event.target.value }))} />
      </label>
      {editingId && <PlaceOptions draft={draft} isCurrentMain={places.find((place) => place.id === editingId)?.is_main} weatherCount={places.filter((place) => place.id !== editingId && place.show_weather).length} totalWeatherCount={places.filter((place) => place.show_weather).length} onChange={setDraft} />}
      <ErrorText message={saveError} />
      <div className="flex gap-2">
        <button type="button" className="btn-secondary flex-1" disabled={busy} onClick={reset}>{t('common.cancel')}</button>
        <button type="submit" className="btn-primary flex-1" disabled={busy || resolving || !draft.name.trim() || draft.lat === '' || draft.lng === ''}>{t('common.save')}</button>
      </div>
    </form>
  );

  return (
    <section className="flex flex-col gap-3" aria-label={t('trip.places')}>
      {!places?.length && <p className="m-0 text-sm text-secondary">{t('trip.placesEmpty')}</p>}
      {readOnly && places?.length > 0 && <p className="m-0 text-sm text-secondary">{t('trip.placesWeatherHint')}</p>}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={reorder} accessibility={{
        screenReaderInstructions: { draggable: t('trip.placeDragInstructions') },
        announcements: {
          onDragStart: ({ active }) => t('trip.placeDragStarted', { name: places?.find((place) => place.id === active.id)?.name }),
          onDragOver: ({ active, over }) => over ? t('trip.placeDragOver', { name: places?.find((place) => place.id === active.id)?.name, position: places?.findIndex((place) => place.id === over.id) + 1 }) : t('trip.placeDragOutside'),
          onDragEnd: ({ active, over }) => over ? t('trip.placeDragDropped', { name: places?.find((place) => place.id === active.id)?.name, position: places?.findIndex((place) => place.id === over.id) + 1 }) : t('trip.placeDragCancelled'),
          onDragCancel: () => t('trip.placeDragCancelled'),
        },
      }}>
        <SortableContext items={(places ?? []).map((place) => place.id)} strategy={verticalListSortingStrategy}>
          {places?.map((place) => (
            <SortablePlace key={place.id} place={place} readOnly={readOnly} busy={busy}>
              {(dragHandle) => (
                <>
                  <h2 className="col-span-2 m-0 min-w-0 truncate text-base font-semibold sm:col-span-1 sm:col-start-2 sm:row-start-1" title={place.name}>{place.name}</h2>
                  <div className="col-start-1 row-start-2 sm:row-start-1">{dragHandle}</div>
                  <div className="col-start-2 row-start-2 flex min-w-0 flex-wrap items-center justify-end sm:col-start-3 sm:row-start-1">
                    <MainDestinationIcon isMain={place.is_main} />
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center"><PlaceWeatherIcon showWeather={place.show_weather} name={place.name} onOpenWeather={onOpenWeather} /></span>
                    {place.url && (
                      <a className="flex h-11 w-11 items-center justify-center text-secondary" href={place.url} target="_blank" rel="noreferrer" aria-label={t('trip.placeOpenMapNamed', { name: place.name })} title={t('trip.placeOpenMap')}>
                        <ExternalLink size={17} aria-hidden="true" />
                      </a>
                    )}
                    <button type="button" className="flex h-11 w-11 items-center justify-center text-secondary" disabled={sharingPlaceId !== null} aria-label={t('trip.placeShareNamed', { name: place.name })} title={t('trip.placeShare')} onClick={() => void share(place)}>
                      <SendHorizontal size={17} aria-hidden="true" />
                    </button>
                    {!readOnly && (
                      <>
                        <button type="button" className="flex h-11 w-11 items-center justify-center text-secondary" disabled={busy} aria-label={t('trip.placeEditNamed', { name: place.name })} title={t('trip.placeEditAction')} aria-expanded={editingId === place.id} onClick={() => editingId === place.id ? reset() : edit(place)}>
                          <Pencil size={17} aria-hidden="true" />
                        </button>
                        <button type="button" className="flex h-11 w-11 items-center justify-center text-[var(--no)]" disabled={busy} aria-label={t('trip.placeRemoveNamed', { name: place.name })} title={t('common.remove')} onClick={() => remove(place)}>
                          <Trash2 size={17} aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </div>
                  {copiedPlaceId === place.id && <p role="status" className="col-span-full m-0 text-xs text-secondary">{t('trip.placeLinkCopied', { name: place.name })}</p>}
                  {place.notes && <div className="col-span-full min-w-0"><MarkdownText>{place.notes}</MarkdownText></div>}
                  {!readOnly && formOpen && editingId === place.id && <div className="col-span-full">{placeForm}</div>}
                </>
              )}
            </SortablePlace>
          ))}
        </SortableContext>
      </DndContext>

      {!readOnly && (formOpen ? (!editingId && placeForm) : (
        <button type="button" className="btn-secondary flex items-center justify-center gap-1" onClick={() => setFormOpen(true)}>
          <Plus size={16} aria-hidden="true" />{t('trip.placeAdd')}
        </button>
      ))}
    </section>
  );
}

function WeatherView({ base, onError }) {
  const [groups, setGroups] = useState(null);
  const [loading, setLoading] = useState(true);
  const [weather, setWeather] = useState({});

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const loadedPlaces = await get(`${base}/places`);
        if (!active) return;
        const groupedPlaces = groupWeatherPlaces(loadedPlaces);
        setGroups(groupedPlaces);
        const results = await Promise.all(groupedPlaces.map(async ([place]) => {
          try {
            return [place.id, await get(`${base}/places/${place.id}/weather`)];
          } catch (err) {
            return [place.id, { error: err.message }];
          }
        }));
        if (active) setWeather(Object.fromEntries(results));
      } catch (err) {
        if (active) {
          setGroups([]);
          onError(err.message);
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [base, onError]);

  if (loading) return <p className="m-0 text-sm text-secondary">{t('common.loading')}</p>;
  if (!groups?.length) return <p className="m-0 text-sm text-secondary">{t('trip.weatherEmpty')}</p>;

  return (
    <section className="flex flex-col gap-4" aria-label={t('trip.weather')}>
      {groups.map((group) => {
        const result = weather[group[0].id];
        return (
          <article key={group[0].id} className="card flex flex-col gap-3 p-4">
            <div className="flex items-start justify-between gap-3">
              <h2 className="m-0 text-base font-semibold">{placeNames.format(group.map((place) => place.name))}</h2>
              {result?.stale && <span className="text-xs text-secondary">{t('trip.weatherYrStale')}</span>}
            </div>
            {result?.history_unavailable && <p className="m-0 text-sm text-secondary">{t('trip.weatherHistoryUnavailable')}</p>}
            {result?.history_stale && !result?.open_meteo_stale && <p className="m-0 text-sm text-secondary">{t('trip.weatherHistoryStale')}</p>}
            {result?.open_meteo_stale && <p className="m-0 text-sm text-secondary">{t('trip.weatherOpenMeteoStale')}</p>}
            {result?.yr_unavailable && <p className="m-0 text-sm text-secondary">{t('trip.weatherYrUnavailable')}</p>}
            {result?.open_meteo_unavailable && <p className="m-0 text-sm text-secondary">{t('trip.weatherOpenMeteoUnavailable')}</p>}
            {result?.error ? (
              <p className="m-0 text-sm text-secondary">{result.error}</p>
            ) : result?.forecast?.length || result?.open_meteo_forecast?.length ? (
              <WeatherForecast forecast={result.forecast} openMeteoForecast={result.open_meteo_forecast} today={result.today} />
            ) : (
              <p className="m-0 text-sm text-secondary">{t('trip.weatherNoForecast')}</p>
            )}
          </article>
        );
      })}
    </section>
  );
}

export function OverviewWeather({ base }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const places = await get(`${base}/places`);
        const place = getOverviewWeatherPlace(places);
        if (!active) return;
        if (!place) {
          setData({ empty: true });
          return;
        }
        try {
          const weather = await get(`${base}/places/${place.id}/weather`);
          if (active) setData({ place, weather });
        } catch (error) {
          if (active) setData({ place, error: error.message });
        }
      } catch (error) {
        if (active) setData({ error: error.message });
      }
    };
    void load();
    return () => { active = false; };
  }, [base]);

  return <OverviewWeatherCard data={data} />;
}

export function OverviewWeatherCard({ data }) {
  if (!data || data.empty) return null;
  const { place, weather, error } = data;
  const todayYr = weather?.forecast?.filter((day) => day.date === weather.today) ?? [];
  const todayOpenMeteo = weather?.open_meteo_forecast?.filter((day) => day.date === weather.today) ?? [];
  return (
    <section className="card flex flex-col gap-3 p-4" aria-label={t('trip.overviewWeather')}>
      <div>
        <h2 className="m-0 text-sm font-semibold uppercase tracking-wide text-secondary">{t('trip.overviewWeather')}</h2>
        {place && <p className="m-0 mt-1 text-base font-semibold">{place.name}</p>}
      </div>
      {weather?.stale && <p className="m-0 text-xs text-secondary">{t('trip.weatherYrStale')}</p>}
      {weather?.open_meteo_stale && <p className="m-0 text-xs text-secondary">{t('trip.weatherOpenMeteoStale')}</p>}
      {error ? <p className="m-0 text-sm text-secondary">{error}</p> : todayYr.length || todayOpenMeteo.length ? (
        <WeatherForecast forecast={todayYr} openMeteoForecast={todayOpenMeteo} today={weather.today} />
      ) : <p className="m-0 text-sm text-secondary">{t('trip.weatherNoToday')}</p>}
    </section>
  );
}

export default function TripView() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const [trip, setTrip] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [newOption, setNewOption] = useState(null);
  const [selectedView, setSelectedView] = useState('overview');
  const [composerTarget, setComposerTarget] = useState(null);
  const [nameDraft, setNameDraft] = useState('');
  const [descriptionDraft, setDescriptionDraft] = useState('');
  const draftTripId = useRef(null);

  useEffect(() => {
    let active = true;
    get(`/api/trips/by-slug/${encodeURIComponent(slug)}`)
      .then((result) => {
        if (active) {
          setTrip(result);
          if (draftTripId.current !== result.id) {
            setNameDraft(result.name);
            setDescriptionDraft(result.description ?? '');
            draftTripId.current = result.id;
          }
          setError('');
        }
      })
      .catch((err) => { if (active) { setTrip(null); setError(err.message); } });
    return () => { active = false; };
  }, [slug]);

  useEffect(() => {
    if (!trip?.id || busy) return undefined;
    let active = true;
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const result = await get(`/api/trips/${trip.id}`);
        if (active) {
          setTrip(result);
          if (result.slug !== slug) navigate(`/trips/${encodeURIComponent(result.slug)}`, { replace: true });
        }
      } catch (err) {
        if (active) setError(err.message);
      }
    };
    const onVisibilityChange = () => { void refresh(); };
    const timer = window.setInterval(refresh, 20_000);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [trip?.id, trip?.status, slug, busy, navigate]);

  useEffect(() => {
    setSelectedView('overview');
  }, [trip?.id]);

  useEffect(() => {
    if (!trip) return;
    setSelectedView((view) => isTripViewDisabled(view, trip.status === 'proposal', trip.my_interest === 'no', trip.can_edit_notes === false) ? 'overview' : view);
  }, [trip?.status, trip?.my_interest, trip?.can_edit_notes]);

  const run = async (action, after) => {
    setBusy(true);
    setError('');
    try {
      const result = await action();
      if (result && result.id) {
        setTrip(result);
        if (result.slug && result.slug !== slug) navigate(`/trips/${encodeURIComponent(result.slug)}`, { replace: true });
      }
      after?.(result);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const people = useMemo(() => new Map((trip?.participants ?? []).map((person) => [person.id, person])), [trip]);
  const bestOptionId = useMemo(() => {
    const scored = (trip?.date_options ?? []).filter((option) => option.score > 0);
    if (scored.length === 0) return null;
    return scored.reduce((best, option) => (option.score > best.score ? option : best)).id;
  }, [trip]);

  if (!trip) {
    return error ? <ErrorText message={error} /> : <p className="text-secondary">{t('common.loading')}</p>;
  }

  const isAdmin = trip.my_role === 'admin';
  const isProposal = trip.status === 'proposal';
  const isConfirmed = trip.status === 'confirmed';
  const isArchived = Boolean(trip.archived_at);
  const isWeatherDisabled = isArchived || trip.can_edit_notes === false;
  const canEditSettings = trip.can_rename || trip.can_edit_description || trip.can_update_theme || trip.can_manage_archive;
  const isGroupOwner = trip.group?.is_owner === true;
  const canAccessSettings = isProposal ? canEditSettings : isGroupOwner;
  const notInterested = trip.my_interest === 'no';
  const activeView = (selectedView === 'settings' && !canAccessSettings) || isTripViewDisabled(selectedView, isProposal, notInterested, isWeatherDisabled) ? 'overview' : selectedView;
  const base = `/api/trips/${trip.id}`;
  const theme = getTripTheme(trip);

  const updateTheme = (themeColor) => run(async () => {
    if (isProposal) return patch(base, { theme_color: themeColor });
    await patch(`/api/groups/${trip.group.id}`, { theme_color: themeColor });
    return get(base);
  });

  const archivedActions = isArchived && trip.can_manage_archive && (
    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn-secondary flex items-center justify-center gap-2 text-sm" disabled={busy} onClick={() => {
        if (window.confirm(t('trip.unarchiveConfirm'))) run(() => post(`${base}/unarchive`));
      }}>
        <RotateCcw size={16} aria-hidden="true" />{t('trip.unarchive')}
      </button>
      <button type="button" className="btn-secondary flex items-center justify-center gap-2 text-sm" style={{ color: 'var(--no)' }} disabled={busy} onClick={() => {
        if (window.confirm(t(trip.group ? 'trip.deleteLinkedConfirm' : 'trip.deleteConfirm'))) {
          run(() => del(base), () => navigate('/', { replace: true }));
        }
      }}>
        <Trash2 size={16} aria-hidden="true" />{t('trip.delete')}
      </button>
    </div>
  );

  return (
    <div className="trip-view trip-view-with-navigation flex flex-col gap-6" style={{ '--trip-color': theme.base }}>
      {activeView === 'overview' && <section className="trip-summary overflow-hidden rounded-xl border border-[var(--border)]">
        <div className="h-1.5 w-full" style={{ background: theme.base }} />
        <div className="flex flex-col gap-6 p-5 sm:p-7">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="m-0 min-w-0 break-words text-2xl font-bold">{trip.name}</h1>
                <span className="rounded-full px-2 py-0.5 text-xs font-semibold" style={{ background: 'var(--highlight)', color: 'var(--on-highlight)' }}>
                  {isArchived ? t('trip.archivedStatus') : isProposal ? t('trips.statusProposal') : t('trips.statusConfirmed')}
                </span>
              </div>
              {trip.description && <MarkdownText>{trip.description}</MarkdownText>}
            </div>
            <div className="flex flex-wrap gap-2">
              {isProposal && !isArchived && canEditSettings && (
                <button type="button" className="btn-secondary flex items-center justify-center gap-2 text-sm" onClick={() => {
                  setNameDraft(trip.name);
                  setDescriptionDraft(trip.description ?? '');
                  setSelectedView('settings');
                }}>
                  <Settings size={16} aria-hidden="true" />{t('trip.settings')}
                </button>
              )}
              {isProposal && archivedActions}
            </div>
          </div>
          {isProposal && <TripSummaryDetails trip={trip} />}
        </div>
      </section>}

      {isConfirmed && activeView === 'overview' && (
        <TripNotes key={trip.id} notes={trip.notes} canEdit={trip.can_edit_notes} onSave={async (notes, previousNotes) => {
          try {
            setTrip(await put(`${base}/notes`, { notes, previous_notes: previousNotes }));
          } catch (err) {
            if (err.status === 409) setTrip(await get(base));
            throw err;
          }
        }} />
      )}

      {isConfirmed && activeView === 'overview' && !isWeatherDisabled && <OverviewWeather key={base} base={base} />}

      {isConfirmed && activeView === 'kvitt' && (
        <section className="flex flex-col items-start gap-4" aria-label={t('account.kvittLink')}>
          <h1 className="sr-only">{t('account.kvittLink')}</h1>
          <div className="w-full">
            {Array.isArray(trip.group?.balances)
              ? <KvittBalancePanel balances={trip.group.balances} people={people} />
              : <p className="m-0 text-sm text-secondary">{t('trip.kvittUnavailable')}</p>}
          </div>
          {Array.isArray(trip.group?.balances) && <KvittTransactions groupId={trip.group.id} />}
          {trip.group?.url && (
            <a href={trip.group.url} className="btn-primary flex items-center justify-center gap-2 text-sm">
              <ExternalLink size={16} aria-hidden="true" />{t('trip.openInKvitt')}
            </a>
          )}
        </section>
      )}

      {activeView === 'lists' && (
        <section className="trip-content-theme flex flex-col gap-4" aria-label={t('trip.lists')}>
          <h1 className="sr-only">{t('trip.lists')}</h1>
          <TripLists key={base} base={base} readOnly={!trip.can_edit_notes} onError={setError} composerTarget={composerTarget} />
        </section>
      )}

      {activeView === 'places' && (
        <section className="trip-content-theme flex flex-col gap-4" aria-label={t('trip.places')}>
          <h1 className="sr-only">{t('trip.places')}</h1>
          <PlacesView
            trip={trip}
            base={base}
            busy={busy}
            onBusyChange={setBusy}
            onError={setError}
            onOpenWeather={isWeatherDisabled ? undefined : () => setSelectedView('weather')}
          />
        </section>
      )}

      {activeView === 'weather' && (
        <section className="flex flex-col gap-4" aria-label={t('trip.weather')}>
          <h1 className="sr-only">{t('trip.weather')}</h1>
          <WeatherView base={base} onError={setError} />
        </section>
      )}

      <ErrorText message={error} />
      {isArchived && (activeView === 'overview' || activeView === 'settings') && <p className="m-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-secondary">{t('trip.archivedNotice')}</p>}
      {isConfirmed && activeView === 'overview' && <TripSummaryDetails trip={trip} />}

      {activeView === 'settings' && (
        <h1 className="sr-only">{t('trip.settingsTitle')}</h1>
      )}
      {activeView === 'settings' && archivedActions}
      {!isArchived && canEditSettings && canAccessSettings && (
        <div hidden={activeView !== 'settings'} className="card p-4 sm:p-6">
          <div className="flex flex-col gap-5">
            <ErrorText message={error} />
            {trip.can_rename && (
              <form className="flex flex-col items-start gap-3" onSubmit={(event) => {
                event.preventDefault();
                run(() => patch(base, { name: nameDraft.trim() }), (result) => setNameDraft(result.name));
              }}>
                <label htmlFor="trip-rename" className="text-sm font-semibold">{t('trip.name')}</label>
                <input id="trip-rename" className="field" required maxLength={100} value={nameDraft} onChange={(event) => setNameDraft(event.target.value)} disabled={busy} />
                <button type="submit" className="btn-secondary" disabled={busy || !nameDraft.trim() || nameDraft.trim() === trip.name.trim()}>{t('trip.rename')}</button>
              </form>
            )}
            {trip.can_edit_description && (
              <form className="flex flex-col items-start gap-3" onSubmit={(event) => {
                event.preventDefault();
                run(() => patch(base, { description: descriptionDraft.trim() ? descriptionDraft : null }), (result) => setDescriptionDraft(result.description ?? ''));
              }}>
                <label htmlFor="trip-description" className="text-sm font-semibold">{t('newTrip.description')}</label>
                <p className="m-0 text-sm text-secondary">{t('trip.markdownHint')}</p>
                <textarea id="trip-description" className="field" rows={4} maxLength={1000} value={descriptionDraft} onChange={(event) => setDescriptionDraft(event.target.value)} disabled={busy} />
                <button type="submit" className="btn-secondary" disabled={busy || descriptionDraft === (trip.description ?? '')}>{t('common.save')}</button>
              </form>
            )}
            {trip.can_update_theme && (
              <Section title={t('trip.theme')}>
                <div className="flex flex-wrap gap-1" role="group" aria-label={t('trip.theme')}>
                  {TRIP_THEMES.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      title={t(`trip.themeNames.${option.id}`)}
                      aria-label={t(`trip.themeNames.${option.id}`)}
                      aria-pressed={theme.id === option.id}
                      disabled={busy}
                      className="flex h-11 w-11 items-center justify-center"
                      onClick={() => updateTheme(option.id)}
                    >
                      <span
                        className="h-7 w-7 rounded-full"
                        style={{
                          background: option.base,
                          outline: theme.id === option.id ? `2px solid ${option.base}` : undefined,
                          outlineOffset: theme.id === option.id ? '2px' : undefined,
                          boxShadow: theme.id === option.id ? `0 0 0 3px rgba(255,255,255,0.9), 0 0 0 5px ${option.base}` : undefined,
                        }}
                      />
                    </button>
                  ))}
                </div>
              </Section>
            )}
            {trip.can_manage_archive && (
              <div className="flex flex-col items-start gap-3 border-t border-[var(--border)] pt-4">
                <p className="m-0 text-sm text-secondary">{t('trip.archiveHint')}</p>
                <button
                  type="button"
                  className="btn-secondary flex items-center gap-2 disabled:cursor-not-allowed disabled:grayscale"
                  style={{ color: 'var(--no)' }}
                  disabled={busy || trip.can_archive !== true}
                  title={trip.can_archive !== true ? t('trip.archiveHint') : undefined}
                  onClick={() => {
                    if (window.confirm(t('trip.archiveConfirm'))) {
                      run(() => post(`${base}/archive`));
                    }
                  }}
                >
                  <Archive size={16} aria-hidden="true" />{t('trip.archive')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {isProposal && activeView === 'overview' && !isArchived && !trip.is_creator && (
        <Section title={t('trip.interestTitle')}>
          <AnswerButtons
            label={t('trip.interestTitle')}
            value={trip.my_interest}
            labels={interestLabels}
            disabled={busy}
            onChange={(interest) => run(() => put(`${base}/interest`, { interest }))}
          />
        </Section>
      )}

      {isProposal && activeView === 'overview' && (
        <Section title={t('trip.datesTitle')}>
          {trip.date_options.length === 0 && <p className="m-0 text-sm text-secondary">{t('trip.noDates')}</p>}
          {trip.my_interest === 'no' && <p className="m-0 text-sm text-secondary">{t('trip.notInterestedDateHint')}</p>}
          {trip.date_options.map((option) => (
            <DateOptionCard
              key={option.id}
              option={option}
              best={trip.date_options.length > 1 && option.id === bestOptionId}
              people={people}
              isAdmin={isAdmin && !isArchived}
              busy={busy || isArchived}
              notInterested={trip.my_interest === 'no'}
              onVote={trip.date_options.length > 1 ? (answer) => run(() => put(`${base}/date-options/${option.id}/vote`, { answer })) : null}
              onRemove={() => run(() => del(`${base}/date-options/${option.id}`))}
            />
          ))}
          {isAdmin && !isArchived && (newOption ? (
            <form
              className="card flex flex-col gap-3 p-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (!newOption.start_date || !newOption.end_date) {
                  setError(t('newTrip.dateRangeRequired'));
                  return;
                }
                run(() => post(`${base}/date-options`, { ...newOption, note: newOption.note || null }), () => setNewOption(null));
              }}
            >
              <DateRangeFields idPrefix="new-option" value={newOption} onChange={setNewOption} />
              <div className="flex gap-2">
                <button type="button" className="btn-secondary flex-1" onClick={() => setNewOption(null)}>{t('common.cancel')}</button>
                <button type="submit" className="btn-primary flex-1" disabled={busy}>{t('common.save')}</button>
              </div>
            </form>
          ) : (
            <button type="button" className="btn-secondary flex items-center justify-center gap-1" onClick={() => setNewOption({ start_date: '', end_date: '', note: '' })}>
              <Plus size={16} aria-hidden="true" />{t('trip.addDate')}
            </button>
          ))}
        </Section>
      )}

      {isAdmin && isProposal && activeView === 'overview' && !isArchived && (
        <>
          <Section title={t('trip.inviteTitle')}>
            <InviteCard
              trip={trip}
              busy={busy}
              onCreate={() => run(() => post(`${base}/invite`), () => get(base).then(setTrip))}
            />
          </Section>
          <Section title={t('trip.confirmTitle')}>
            <ConfirmCard
              key={`${trip.participants.length}-${trip.date_options.length}`}
              trip={trip}
              bestOptionId={bestOptionId}
              busy={busy}
              onConfirm={(body) => run(() => post(`${base}/confirm`, body))}
            />
          </Section>
        </>
      )}
      <TripBottomNav activeView={activeView} isProposal={isProposal} notInterested={notInterested} isWeatherDisabled={isWeatherDisabled} canAccessSettings={canAccessSettings} composerRef={setComposerTarget} onSelect={(id) => {
        setSelectedView(id);
        window.scrollTo({ top: 0 });
      }} />
    </div>
  );
}
