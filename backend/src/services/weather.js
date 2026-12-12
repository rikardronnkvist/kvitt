import { db } from '../db/database.js';
import { find as findTimeZones } from 'geo-tz/all';
import { getTimes } from 'suncalc';

const MET_FORECAST_URL = 'https://api.met.no/weatherapi/locationforecast/2.0/compact';
const DEFAULT_CACHE_SECONDS = 60 * 60;

export function roundCacheCoordinates(lat, lng) {
  return {
    lat: Number(Number(lat).toFixed(3)),
    lng: Number(Number(lng).toFixed(3)),
  };
}

function weatherSamples(payload) {
  const timeseries = payload?.properties?.timeseries;
  if (!Array.isArray(timeseries)) {
    throw new Error('Invalid weather provider payload');
  }

  const samples = [];
  for (const entry of timeseries) {
    const time = typeof entry.time === 'string' ? Date.parse(entry.time) : NaN;
    const details = entry.data?.instant?.details;
    const temperature = Number(details?.air_temperature);
    const wind = Number(details?.wind_speed);
    if (!Number.isFinite(time) || !Number.isFinite(temperature) || !Number.isFinite(wind)) continue;

    const nextHour = entry.data?.next_1_hours;
    const nextSixHours = entry.data?.next_6_hours;
    const precipitation = Number(nextHour?.details?.precipitation_amount
      ?? nextSixHours?.details?.precipitation_amount
      ?? 0);
    const symbolCode = nextHour?.summary?.symbol_code
      ?? nextSixHours?.summary?.symbol_code
      ?? null;

    samples.push({
      time: entry.time,
      temperature,
      wind,
      precipitation: Number.isFinite(precipitation) ? precipitation : 0,
      symbolCode,
    });
  }
  return samples;
}

function localParts(date, formatter) {
  const parts = Object.fromEntries(formatter.formatToParts(date).map(({ type, value }) => [type, value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), minute: Number(parts.minute) };
}

function weatherFormatter(timeZone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
}

function solarTimes(day, formatter, lat, lng) {
  const localNoon = Date.parse(`${day}T12:00:00Z`);
  let timestamp = localNoon;
  for (let i = 0; i < 3; i += 1) {
    const parts = localParts(new Date(timestamp), formatter);
    const localAsUtc = Date.parse(`${parts.date}T${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}:00Z`);
    timestamp += localNoon - localAsUtc;
  }
  const times = getTimes(new Date(timestamp), lat, lng, 0, (localNoon - timestamp) / 60_000);
  const format = (value) => {
    if (!value || !Number.isFinite(value.getTime())) return null;
    const parts = localParts(value, formatter);
    if (parts.date !== day) return null;
    return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
  };
  return { sunrise: format(times.sunrise), sunset: format(times.sunset) };
}

function summarizeWeather(samples, formatter) {
  const byDate = new Map();
  for (const sample of samples) {
    const { date, hour } = localParts(new Date(sample.time), formatter);
    const day = byDate.get(date) ?? {
      date,
      temperatures: [],
      precipitation: 0,
      winds: [],
      symbols: [],
    };
    day.temperatures.push(sample.temperature);
    day.precipitation += sample.precipitation;
    day.winds.push(sample.wind);
    if (sample.symbolCode) day.symbols.push({ hour, code: sample.symbolCode });
    byDate.set(date, day);
  }

  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).map((day) => {
    const periods = Object.fromEntries(['night', 'morning', 'afternoon', 'evening'].map((period, index) => {
      const start = index * 6;
      const symbol = day.symbols
        .filter((entry) => entry.hour >= start && entry.hour < start + 6)
        .sort((a, b) => Math.abs(a.hour - start - 3) - Math.abs(b.hour - start - 3))[0];
      return [period, symbol?.code ?? null];
    }));
    return {
      date: day.date,
      min_temp: Math.round(Math.min(...day.temperatures) * 10) / 10,
      max_temp: Math.round(Math.max(...day.temperatures) * 10) / 10,
      precip_mm: Math.round(day.precipitation * 10) / 10,
      wind_max: Math.round(Math.max(...day.winds) * 10) / 10,
      symbol_code: periods.afternoon ?? day.symbols[0]?.code ?? null,
      periods,
    };
  });
}

export function normalizeWeatherForecast(payload, timeZone = 'UTC') {
  return summarizeWeather(weatherSamples(payload), weatherFormatter(timeZone));
}

function parseExpires(value, now) {
  if (value) {
    const timestamp = Date.parse(value);
    if (Number.isFinite(timestamp)) return new Date(timestamp).toISOString();
  }
  return new Date(now.getTime() + DEFAULT_CACHE_SECONDS * 1000).toISOString();
}

function selectForecast(forecast, startDate, endDate) {
  const filtered = forecast.filter((day) => (!startDate || day.date >= startDate) && (!endDate || day.date <= endDate));
  return startDate && endDate ? filtered : filtered.slice(0, 7);
}

export class WeatherUnavailableError extends Error {
  constructor() {
    super('Weather provider unavailable');
    this.status = 503;
  }
}

export async function getWeatherForecast({
  lat,
  lng,
  startDate,
  endDate,
  dbInstance = db,
  fetchImpl = fetch,
  now = new Date(),
  userAgent = process.env.WEATHER_USER_AGENT,
  timeZone = findTimeZones(lat, lng)[0],
}) {
  const coordinates = roundCacheCoordinates(lat, lng);
  const formatter = weatherFormatter(timeZone);
  const today = localParts(now, formatter).date;
  const firstDate = startDate ?? today;
  const lastDate = endDate ?? new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
  const stored = dbInstance.prepare(`
    SELECT lat, lng, payload, expires_at, last_modified
    FROM weather_cache
    WHERE lat = ? AND lng = ?
  `).get(coordinates.lat, coordinates.lng);

  const cachedPayload = stored ? JSON.parse(stored.payload) : null;
  const cache = cachedPayload?.version === 3 && Array.isArray(cachedPayload.samples) ? stored : null;
  const weatherResult = (samples, stale) => {
    const forecast = selectForecast(summarizeWeather(samples, formatter), firstDate, lastDate);
    if (forecast.length) forecast[0] = { ...forecast[0], ...solarTimes(forecast[0].date, formatter, lat, lng) };
    return { forecast, stale, time_zone: timeZone, today };
  };
  const cachedResult = (stale) => weatherResult(cachedPayload.samples, stale);
  const cacheValid = cache && new Date(cache.expires_at).getTime() > now.getTime();
  if (cacheValid) {
    return cachedResult(false);
  }

  if (!userAgent) {
    if (cache) return cachedResult(true);
    throw new WeatherUnavailableError();
  }

  const headers = { 'User-Agent': userAgent };
  if (cache?.last_modified) headers['If-Modified-Since'] = cache.last_modified;

  let response;
  try {
    const url = new URL(MET_FORECAST_URL);
    url.searchParams.set('lat', String(coordinates.lat));
    url.searchParams.set('lon', String(coordinates.lng));
    response = await fetchImpl(url, { headers });
  } catch {
    if (cache) return cachedResult(true);
    throw new WeatherUnavailableError();
  }

  if (response.status === 304) {
    if (!cache) throw new WeatherUnavailableError();
    const expiresAt = parseExpires(response.headers?.get?.('Expires'), now);
    dbInstance.prepare('UPDATE weather_cache SET expires_at = ?, last_modified = COALESCE(?, last_modified) WHERE lat = ? AND lng = ?')
      .run(expiresAt, response.headers?.get?.('Last-Modified') ?? null, coordinates.lat, coordinates.lng);
    return cachedResult(false);
  }

  if (!response.ok) {
    if (cache) return cachedResult(true);
    throw new WeatherUnavailableError();
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    if (cache) return cachedResult(true);
    throw new WeatherUnavailableError();
  }

  let samples;
  try {
    samples = weatherSamples(payload);
  } catch {
    if (cache) return cachedResult(true);
    throw new WeatherUnavailableError();
  }

  const expiresAt = parseExpires(response.headers?.get?.('Expires'), now);
  const lastModified = response.headers?.get?.('Last-Modified') ?? null;
  dbInstance.prepare(`
    INSERT INTO weather_cache (lat, lng, payload, expires_at, last_modified)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(lat, lng) DO UPDATE SET
      payload = excluded.payload,
      expires_at = excluded.expires_at,
      last_modified = excluded.last_modified
  `).run(coordinates.lat, coordinates.lng, JSON.stringify({ version: 3, samples }), expiresAt, lastModified);

  return weatherResult(samples, false);
}
