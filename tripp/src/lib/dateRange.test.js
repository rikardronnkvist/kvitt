import test from 'node:test';
import assert from 'node:assert/strict';
import { selectRangeDay, toCalendarDate, toIsoDate } from './dateRange.js';

test('selecting a new start clears the end and preserves the option metadata', () => {
  const value = { key: 'option-1', note: 'Ledigt', start_date: '2027-05-06', end_date: '2027-05-09' };
  assert.deepEqual(selectRangeDay(value, toCalendarDate('2027-06-01'), false), {
    ...value, start_date: '2027-06-01', end_date: '',
  });
  assert.equal(value.end_date, '2027-05-09');
});

test('selecting an end supports both a range and a single day', () => {
  const value = { start_date: '2027-12-31', end_date: '', note: 'Nyår' };
  for (const end_date of ['2027-12-31', '2028-01-02']) {
    assert.deepEqual(selectRangeDay(value, toCalendarDate(end_date), true), { ...value, end_date });
  }
});

test('an end before the start or an empty range starts a new selection', () => {
  const value = { start_date: '2027-05-06', end_date: '2027-05-09' };
  assert.deepEqual(selectRangeDay(value, toCalendarDate('2027-05-01'), true), {
    start_date: '2027-05-01', end_date: '',
  });
  assert.deepEqual(selectRangeDay({ start_date: '', end_date: '' }, toCalendarDate('2027-05-01'), true), {
    start_date: '2027-05-01', end_date: '',
  });
});

test('calendar conversions preserve local dates at DST and year boundaries', () => {
  assert.equal(toCalendarDate(''), undefined);
  for (const iso of ['2027-03-28', '2027-10-31', '2027-12-31', '2028-01-01', '2028-02-29']) {
    const date = toCalendarDate(iso);
    assert.equal(date.getHours(), 0);
    assert.equal(toIsoDate(date), iso);
    assert.equal(toIsoDate(new Date(`${iso}T23:30:00`)), iso);
  }
});
