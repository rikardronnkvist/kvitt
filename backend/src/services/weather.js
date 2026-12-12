import { db } from '../db/database.js';

const MET_FORECAST_URL = 'https://api.met.no/weatherapi/locationforecast/2.0/compact';
const DEFAULT_CACHE_SECONDS = 60 * 60;

export function roundCacheCoordinates(lat, lng) {
  return {
    lat: Number(Number(lat).toFixed(3)),
    lng: Number(Number(lng).toFixed(3)),
  };
}

export function normalizeWeatherForecast(payload) {
  const timeseries = payload?.properties?.timeseries;
  if (!Array.isArray(timeseries)) {
    throw new Error('Invalid weather provider payload');
  }

  const byDate = new Map();
  for (const entry of timeseries) {
    const date = typeof entry.time === 'string' ? entry.time.slice(0, 10) : null;
    const details = entry.data?.instant?.details;
    const temperature = Number(details?.air_temperature);
    const wind = Number(details?.wind_speed);
    if (!date || !Number.isFinite(temperature) || !Number.isFinite(wind)) continue;

    const nextHour = entry.data?.next_1_hours;
    const nextSixHours = entry.data?.next_6_hours;
    const precipitation = Number(nextHour?.details?.precipitation_amount
      ?? nextSixHours?.details?.precipitation_amount
      ?? 0);
    const symbolCode = nextHour?.summary?.symbol_code
      ?? nextSixHours?.summary?.symbol_code
      ?? nextSixHours?.summary?.symbol_code
      ?? null;

    const day = byDate.get(date) ?? {
      date,
      temperatures: [],
      precipitation: 0,
      winds: [],
      symbols: [],
    };
    day.temperatures.push(temperature);
    day.precipitation += Number.isFinite(precipitation) ? precipitation : 0;
    day.winds.push(wind);
    if (symbolCode) day.symbols.push({ time: entry.time, code: symbolCode });
    byDate.set(date, day);
  }

  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).map((day) => {
    const noon = day.symbols.find((symbol) => symbol.time.includes('T12:')) ?? day.symbols[0];
    return {
      date: day.date,
      min_temp: Math.round(Math.min(...day.temperatures) * 10) / 10,
      max_temp: Math.round(Math.max(...day.temperatures) * 10) / 10,
      precip_mm: Math.round(day.precipitation * 10) / 10,
      wind_max: Math.round(Math.max(...day.winds) * 10) / 10,
      symbol_code: noon?.code ?? null,
    };
  });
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
}) {
  const coordinates = roundCacheCoordinates(lat, lng);
  const stored = dbInstance.prepare(`
    SELECT lat, lng, payload, expires_at, last_modified
    FROM weather_cache
    WHERE lat = ? AND lng = ?
  `).get(coordinates.lat, coordinates.lng);

  const cachedPayload = stored ? JSON.parse(stored.payload) : null;
  const cache = cachedPayload?.version === 2 && Array.isArray(cachedPayload.forecast) ? stored : null;
  const cachedResult = (stale) => ({
    forecast: selectForecast(cachedPayload.forecast, startDate, endDate),
    stale,
  });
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

  let forecast;
  try {
    forecast = normalizeWeatherForecast(payload);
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
  `).run(coordinates.lat, coordinates.lng, JSON.stringify({ version: 2, forecast }), expiresAt, lastModified);

  return { forecast: selectForecast(forecast, startDate, endDate), stale: false };
}
