import { Cloud, CloudDrizzle, CloudFog, CloudHail, CloudLightning, CloudMoon, CloudRain, CloudSnow, CloudSun, Moon, Sun, Sunrise, Sunset } from 'lucide-react';
import { useState } from 'react';
import { t } from '../lib/i18n.js';

const periods = [
  ['night', 'trip.weatherNight'],
  ['morning', 'trip.weatherMorning'],
  ['afternoon', 'trip.weatherAfternoon'],
  ['evening', 'trip.weatherEvening'],
];
const weekdayDate = new Intl.DateTimeFormat('sv-SE', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });
const shortDate = new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const number = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 });

function dayLabel(day, today) {
  const date = new Date(`${day}T00:00:00Z`);
  if (day === today) return t('trip.weatherToday', { date: shortDate.format(date) });
  const label = weekdayDate.format(date);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function weatherIcon(code) {
  if (!code) return { Icon: null, label: 'unknown' };
  const night = /_(?:night|polartwilight)$/u.test(code);
  if (code.includes('thunder')) return { Icon: CloudLightning, label: 'thunder' };
  if (code.includes('sleet')) return { Icon: CloudHail, label: 'sleet' };
  if (code.includes('snow')) return { Icon: CloudSnow, label: 'snow' };
  if (code.includes('rain')) return { Icon: code.includes('light') ? CloudDrizzle : CloudRain, label: 'rain' };
  if (code.startsWith('fog')) return { Icon: CloudFog, label: 'fog' };
  if (code.startsWith('partlycloudy')) return { Icon: night ? CloudMoon : CloudSun, label: 'partlyCloudy' };
  if (code.startsWith('cloudy')) return { Icon: Cloud, label: 'cloudy' };
  if (code.startsWith('fair')) return { Icon: night ? CloudMoon : CloudSun, label: 'fair' };
  if (code.startsWith('clearsky')) return { Icon: night ? Moon : Sun, label: 'clear' };
  return { Icon: null, label: 'unknown' };
}

function Temperature({ value }) {
  return <span style={{ color: value < 0 ? 'var(--weather-cold)' : value > 0 ? 'var(--secondary-text)' : undefined }}>{number.format(value)}°</span>;
}

function WeatherRow({ day, source }) {
  return (
    <div className="grid grid-cols-12 items-center gap-x-2 gap-y-3 py-2 md:grid-cols-[minmax(120px,1.4fr)_repeat(4,minmax(52px,0.7fr))_minmax(95px,1fr)_minmax(70px,0.8fr)_minmax(60px,0.7fr)] md:gap-y-0">
      <span className="col-span-12 text-xs font-semibold text-secondary md:col-span-1">{source}</span>
      {day ? (
        <>
          {periods.map(([key, label]) => {
            const { Icon, label: condition } = weatherIcon(day.periods?.[key]);
            const iconColor = ['rain', 'snow', 'sleet'].includes(condition)
              ? 'var(--weather-cold)'
              : ['clear', 'fair', 'partlyCloudy'].includes(condition) && !/_(?:night|polartwilight)$/u.test(day.periods?.[key] ?? '')
                ? 'var(--weather-sun)'
                : 'var(--text-secondary)';
            return (
              <div key={key} className="col-span-3 flex flex-col items-center gap-1 text-center md:col-span-1">
                {key === 'afternoon' ? (
                  <>
                    <span className="text-xs text-secondary md:hidden" aria-hidden="true">{t('trip.weatherAfternoonShort')}</span>
                    <span className="sr-only">{t(label)}</span>
                  </>
                ) : <span className="text-xs text-secondary md:sr-only">{t(label)}</span>}
                {Icon
                  ? <Icon size={25} style={{ color: iconColor }} role="img" aria-label={t(`trip.weatherConditions.${condition}`)} />
                  : <span className="text-secondary" aria-label={t('trip.weatherConditions.unknown')}>–</span>}
              </div>
            );
          })}
          <div className="col-span-4 whitespace-nowrap text-center text-xs font-semibold md:col-span-1 md:text-sm">
            <span className="block text-xs font-normal text-secondary md:hidden" aria-hidden="true">{t('trip.weatherHighLowShort')}</span>
            <span className="sr-only">{t('trip.weatherHighLow')}</span>
            <Temperature value={day.max_temp} /><span className="px-0.5 text-secondary">/</span><Temperature value={day.min_temp} />
          </div>
          <div className="col-span-4 text-center text-sm md:col-span-1">
            <span className="block text-xs text-secondary md:sr-only">{t('trip.weatherPrecipitation')}</span>
            {number.format(day.precip_mm)} mm
          </div>
          <div className="col-span-4 text-center text-sm md:col-span-1">
            <span className="block text-xs text-secondary md:sr-only">{t('trip.weatherWind')}</span>
            {number.format(day.wind_max)} m/s
          </div>
        </>
      ) : <span className="col-span-12 text-sm text-secondary md:col-span-7">{t('trip.weatherProviderNoDay')}</span>}
    </div>
  );
}

export default function WeatherForecast({ forecast, openMeteoForecast = [], today }) {
  const [expanded, setExpanded] = useState(false);
  const lastDefaultDate = new Date(Date.parse(`${today}T00:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10);
  const yrByDate = new Map(forecast.filter((day) => day.date >= today).map((day) => [day.date, day]));
  const openByDate = new Map([
    ...forecast.filter((day) => day.date < today),
    ...openMeteoForecast,
  ].map((day) => [day.date, day]));
  const dates = [...new Set([...yrByDate.keys(), ...openByDate.keys()])].sort();
  const visibleDates = expanded ? dates : dates.filter((date) => date <= lastDefaultDate);
  const hasMore = dates.some((date) => date > lastDefaultDate);
  const sunDay = forecast.find((day) => day.date === today && day.sunrise !== undefined)
    ?? openMeteoForecast.find((day) => day.date === today && day.sunrise !== undefined)
    ?? forecast.find((day) => day.sunrise !== undefined || day.sunset !== undefined);
  return (
    <div className="rounded-xl bg-[color-mix(in_srgb,var(--trip-color)_9%,var(--surface))] p-2">
      <div className="hidden items-end gap-2 px-3 pb-2 text-center text-xs text-secondary md:grid md:grid-cols-[minmax(120px,1.4fr)_repeat(4,minmax(52px,0.7fr))_minmax(95px,1fr)_minmax(70px,0.8fr)_minmax(60px,0.7fr)]">
        <span />
        {periods.map(([key, label]) => <span key={key}>{t(label)}</span>)}
        <span>{t('trip.weatherHighLow')}</span>
        <span>{t('trip.weatherPrecipitation')}</span>
        <span>{t('trip.weatherWind')}</span>
      </div>
      <div className="flex flex-col gap-2">
        {visibleDates.map((date) => (
          <div key={date} aria-current={date === today ? 'date' : undefined} className={`rounded-lg border-l-4 px-3 py-3 ${date === today ? 'border-[var(--trip-color)] bg-[color-mix(in_srgb,var(--trip-color)_12%,var(--surface))]' : date < today ? 'border-transparent bg-[color-mix(in_srgb,gray_12%,var(--surface))] saturate-50' : 'border-transparent bg-[var(--surface)]'}`}>
            <p className="m-0 text-sm font-semibold">{dayLabel(date, today)}</p>
            {date >= today && <WeatherRow day={yrByDate.get(date)} source={t('trip.weatherProviderYr')} />}
            <div className={date >= today ? 'border-t border-[var(--border)]' : ''}>
              <WeatherRow day={openByDate.get(date)} source={t('trip.weatherProviderOpenMeteo')} />
            </div>
          </div>
        ))}
      </div>
      {hasMore && (
        <button type="button" className="mt-3 w-full text-sm font-semibold text-secondary" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
          {t(expanded ? 'trip.weatherShowLess' : 'trip.weatherShowMore')}
        </button>
      )}
      {sunDay && (
        <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 px-3 pb-1 pt-3 text-xs text-secondary">
          <span className="inline-flex items-center gap-1"><Sunrise size={15} style={{ color: 'var(--weather-sun)' }} aria-hidden="true" />{t('trip.weatherSunrise')} {sunDay.sunrise ?? t('trip.weatherSunUnavailable')}</span>
          <span className="inline-flex items-center gap-1"><Sunset size={15} style={{ color: 'var(--weather-sun)' }} aria-hidden="true" />{t('trip.weatherSunset')} {sunDay.sunset ?? t('trip.weatherSunUnavailable')}</span>
        </div>
      )}
    </div>
  );
}
