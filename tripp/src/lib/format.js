const dayMonth = new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayOnly = new Intl.DateTimeFormat('sv-SE', { day: 'numeric', timeZone: 'UTC' });
const weekday = new Intl.DateTimeFormat('sv-SE', { weekday: 'short', timeZone: 'UTC' });
const full = new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const currency = new Intl.NumberFormat('sv-SE', { style: 'currency', currency: 'SEK', minimumFractionDigits: 0, maximumFractionDigits: 0 });

const toDate = (iso) => new Date(`${iso}T00:00:00Z`);
const clean = (text) => text.replace('.', '');

export function formatDate(iso) {
  return iso ? full.format(toDate(iso)) : '';
}

export function formatCurrency(amount) {
  return currency.format(amount);
}

// The year is shown when the range is not entirely in the current year, so options in
// different years are never displayed identically.
export function formatRange(start, end, now = new Date()) {
  if (!start || !end) return '';
  const a = toDate(start);
  const b = toDate(end);
  const thisYear = now.getUTCFullYear();
  const crossYear = a.getUTCFullYear() !== b.getUTCFullYear();
  const showYear = crossYear || a.getUTCFullYear() !== thisYear;
  const withYear = (date, text) => (showYear ? `${text} ${date.getUTCFullYear()}` : text);
  if (start === end) return withYear(a, clean(dayMonth.format(a)));
  if (crossYear) return `${withYear(a, clean(dayMonth.format(a)))} – ${withYear(b, clean(dayMonth.format(b)))}`;
  const sameMonth = a.getUTCMonth() === b.getUTCMonth();
  const range = sameMonth
    ? `${dayOnly.format(a)}–${clean(dayMonth.format(b))}`
    : `${clean(dayMonth.format(a))} – ${clean(dayMonth.format(b))}`;
  return withYear(b, range);
}

export function formatRangeDetail(start, end) {
  if (!start || !end) return '';
  const days = Math.round((toDate(end) - toDate(start)) / 86_400_000) + 1;
  return `${clean(weekday.format(toDate(start)))}–${clean(weekday.format(toDate(end)))} · ${days} ${days === 1 ? 'dag' : 'dagar'}`;
}
