import { useState } from 'react';
import { createPortal } from 'react-dom';
import { DayPicker } from 'react-day-picker';
import { sv } from 'react-day-picker/locale';
import 'react-day-picker/style.css';
import { Calendar } from 'lucide-react';
import ModalShell from './ModalShell.jsx';
import { t } from '../lib/i18n.js';

export default function DateTimePicker({ value, onChange }) {
  const [calendarOpen, setCalendarOpen] = useState(false);

  const dateValue = value?.slice(0, 10) || '';
  const timeValue = value?.slice(11, 16) || '';

  function handleDateChange(newDate) {
    const sanitized = [
      String(newDate.getFullYear()).padStart(4, '0'),
      String(newDate.getMonth() + 1).padStart(2, '0'),
      String(newDate.getDate()).padStart(2, '0'),
    ].join('-');
    onChange(sanitized + 'T' + (timeValue || '00:00'));
    setCalendarOpen(false);
  }

  function openDatePicker() {
    setCalendarOpen(true);
  }

  function handleTimeChange(newTime) {
    onChange((dateValue || '') + 'T' + newTime);
  }

  // Normalizes loose input: "1234"→"12:34", "345"→"03:45", "3:45"→"03:45"
  function formatTimeOnBlur(raw) {
    const digits = raw.replace(/\D/g, '');
    let h, m;
    if (raw.includes(':')) {
      const [left, right] = raw.split(':');
      h = left.replace(/\D/g, '').padStart(2, '0');
      m = (right || '').replace(/\D/g, '').padEnd(2, '0').slice(0, 2);
    } else if (digits.length <= 2) {
      h = digits.padStart(2, '0');
      m = '00';
    } else if (digits.length === 3) {
      h = digits.slice(0, 1).padStart(2, '0');
      m = digits.slice(1);
    } else {
      h = digits.slice(0, 2);
      m = digits.slice(2, 4);
    }
    const formatted = `${h}:${m}`;
    if (/^\d{2}:\d{2}$/.test(formatted)) handleTimeChange(formatted);
  }

  return (
    <div className="grid grid-cols-2 gap-2">
      <div className="relative flex items-center">
        <input
          type="text"
          readOnly
          value={dateValue}
          onClick={openDatePicker}
          aria-label={t('calendar.date')}
          aria-haspopup="dialog"
          aria-expanded={calendarOpen}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              openDatePicker();
            }
          }}
          style={{ paddingRight: '2.5rem', cursor: 'pointer' }}
          required
        />
        <Calendar size={16} aria-hidden="true" onClick={openDatePicker} style={{ position: 'absolute', right: '0.75rem', cursor: 'pointer', color: 'var(--text-muted)' }} />
      </div>
      <div className="relative flex items-center">
        <input
          type="text"
          inputMode="numeric"
          placeholder={t('calendar.timePlaceholder')}
          aria-label={t('calendar.time')}
          pattern="\d{2}:\d{2}"
          value={timeValue}
          onChange={(e) => handleTimeChange(e.target.value)}
          onBlur={(e) => formatTimeOnBlur(e.target.value)}
          required
        />
      </div>
      {calendarOpen && createPortal(
        <ModalShell compact title={t('calendar.chooseDate')} onClose={() => setCalendarOpen(false)}>
          <DayPicker
            className="date-time-calendar"
            mode="single"
            required
            autoFocus
            locale={sv}
            ISOWeek
            showWeekNumber
            selected={dateValue ? new Date(`${dateValue}T00:00:00`) : undefined}
            defaultMonth={dateValue ? new Date(`${dateValue}T00:00:00`) : new Date()}
            onSelect={handleDateChange}
            labels={{
              labelNav: () => t('calendar.navigation'),
              labelNext: () => t('calendar.nextMonth'),
              labelPrevious: () => t('calendar.previousMonth'),
              labelWeekNumber: (number) => t('calendar.weekNumber', { number }),
              labelWeekNumberHeader: () => t('calendar.week'),
              labelDayButton: (day) => day.toLocaleDateString('sv-SE', { year: 'numeric', month: 'long', day: 'numeric' }),
            }}
          />
        </ModalShell>,
        document.body,
      )}
    </div>
  );
}
