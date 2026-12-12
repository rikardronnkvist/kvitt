import { useState } from 'react';
import { DayPicker } from 'react-day-picker';
import { sv } from 'react-day-picker/locale';
import 'react-day-picker/style.css';
import ModalShell from './ModalShell.jsx';
import { selectRangeDay, toCalendarDate, toIsoDate } from '../lib/dateRange.js';
import { formatDate, formatRange } from '../lib/format.js';
import { t } from '../lib/i18n.js';

export default function DateRangeFields({ value, onChange, idPrefix, withNote = true }) {
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [selectingEnd, setSelectingEnd] = useState(false);
  const from = toCalendarDate(value.start_date);
  const to = toCalendarDate(value.end_date);
  const openCalendar = (end) => {
    setSelectingEnd(end && Boolean(from));
    setCalendarOpen(true);
  };
  const selectDay = (_range, day) => {
    const next = selectRangeDay(value, day, selectingEnd);
    onChange(next);
    setSelectingEnd(!next.end_date);
  };

  return (
    <div className="grid grid-cols-2 gap-2">
      <label className="flex flex-col gap-1 text-xs text-secondary" htmlFor={`${idPrefix}-start`}>
        {t('newTrip.from')}
        <button id={`${idPrefix}-start`} type="button" className="field text-left" aria-haspopup="dialog" aria-expanded={calendarOpen} onClick={() => openCalendar(false)}>
          {value.start_date || t('newTrip.chooseDate')}
        </button>
      </label>
      <label className="flex flex-col gap-1 text-xs text-secondary" htmlFor={`${idPrefix}-end`}>
        {t('newTrip.to')}
        <button id={`${idPrefix}-end`} type="button" className="field text-left" aria-haspopup="dialog" aria-expanded={calendarOpen} onClick={() => openCalendar(true)}>
          {value.end_date || t('newTrip.chooseDate')}
        </button>
      </label>
      {withNote && (
        <label className="col-span-2 flex flex-col gap-1 text-xs text-secondary" htmlFor={`${idPrefix}-note`}>
          {t('newTrip.note')}
          <input id={`${idPrefix}-note`} className="field" maxLength={80} placeholder={t('newTrip.notePlaceholder')} value={value.note || ''} onChange={(event) => onChange({ ...value, note: event.target.value })} />
        </label>
      )}
      {calendarOpen && (
        <ModalShell title={t('newTrip.chooseDate')} onClose={() => setCalendarOpen(false)}>
          <p className="mb-3 mt-0 text-sm" aria-live="polite">
            {from && to ? formatRange(value.start_date, value.end_date) : t(selectingEnd ? 'newTrip.chooseTo' : 'newTrip.chooseFrom')}
          </p>
          <DayPicker
            className="trip-date-calendar"
            mode="range"
            required
            autoFocus
            locale={sv}
            ISOWeek
            showWeekNumber
            defaultMonth={from || new Date()}
            selected={from ? { from, to } : undefined}
            disabled={selectingEnd && from ? { before: from } : undefined}
            onSelect={selectDay}
            labels={{
              labelNav: () => t('calendar.navigation'),
              labelNext: () => t('calendar.nextMonth'),
              labelPrevious: () => t('calendar.previousMonth'),
              labelWeekNumber: (number) => t('calendar.weekNumber', { number }),
              labelWeekNumberHeader: () => t('calendar.week'),
              labelDayButton: (day) => formatDate(toIsoDate(day)),
            }}
          />
          <button type="button" className="btn-primary mt-4 w-full" disabled={!from || !to} onClick={() => setCalendarOpen(false)}>
            {t('common.done')}
          </button>
        </ModalShell>
      )}
    </div>
  );
}
