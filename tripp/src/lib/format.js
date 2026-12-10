const dayMonth = new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayOnly = new Intl.DateTimeFormat('sv-SE', { day: 'numeric', timeZone: 'UTC' });
const weekday = new Intl.DateTimeFormat('sv-SE', { weekday: 'short', timeZone: 'UTC' });
const full = new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const toDate = (iso) => new Date(`${iso}T00:00:00Z`);
const clean = (text) => text.replace('.', '');

export function formatDate(iso) {
  return iso ? full.format(toDate(iso)) : '';
}

export function formatRange(start, end) {
  if (!start || !end) return '';
  const a = toDate(start);
  const b = toDate(end);
  const sameMonth = a.getUTCFullYear() === b.getUTCFullYear() && a.getUTCMonth() === b.getUTCMonth();
  if (start === end) return clean(dayMonth.format(a));
  return sameMonth
    ? `${dayOnly.format(a)}–${clean(dayMonth.format(b))}`
    : `${clean(dayMonth.format(a))} – ${clean(dayMonth.format(b))}`;
}

export function formatRangeDetail(start, end) {
  if (!start || !end) return '';
  const days = Math.round((toDate(end) - toDate(start)) / 86_400_000) + 1;
  return `${clean(weekday.format(toDate(start)))}–${clean(weekday.format(toDate(end)))} · ${days} ${days === 1 ? 'dag' : 'dagar'}`;
}
