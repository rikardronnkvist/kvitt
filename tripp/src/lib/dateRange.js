export function toCalendarDate(iso) {
  return iso ? new Date(`${iso}T00:00:00`) : undefined;
}

export function toIsoDate(date) {
  return [
    String(date.getFullYear()).padStart(4, '0'),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

export function selectRangeDay(value, day, selectingEnd) {
  const date = toIsoDate(day);
  if (selectingEnd && value.start_date && date >= value.start_date) {
    return { ...value, end_date: date };
  }
  return { ...value, start_date: date, end_date: '' };
}
