import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import {
  getWeatherForecast,
  getOpenMeteoWeather,
  normalizeWeatherForecast,
  roundCacheCoordinates,
} from '../weather.js';

function createDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE weather_cache (
      lat REAL NOT NULL,
      lng REAL NOT NOT NULL,
      payload TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      last_modified TEXT,
      PRIMARY KEY (lat, lng)
    );
    CREATE TABLE weather_history_cache (
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      payload TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      PRIMARY KEY (lat, lng)
    );
  `.replace('lng REAL NOT NOT NULL', 'lng REAL NOT NULL'));
  return db;
}

function historyPayload() {
  const time = Array.from({ length: 360 }, (_, hour) => Date.parse('2027-05-01T00:00:00Z') / 1000 + hour * 3600);
  return { hourly: {
    time,
    temperature_2m: time.map((_, hour) => hour % 24),
    wind_speed_10m: time.map(() => 4),
    precipitation: time.map(() => 0.1),
    weather_code: time.map((_, hour) => hour % 24 < 12 ? 2 : 61),
    is_day: time.map((_, hour) => Number(hour % 24 >= 6 && hour % 24 < 18)),
  } };
}

function providerPayload() {
  return {
    properties: {
      timeseries: [
        {
          time: '2027-05-06T06:00:00Z',
          data: {
            instant: { details: { air_temperature: 8, wind_speed: 4 } },
            next_1_hours: { summary: { symbol_code: 'partlycloudy_day' }, details: { precipitation_amount: 1.2 } },
          },
        },
        {
          time: '2027-05-06T12:00:00Z',
          data: {
            instant: { details: { air_temperature: 14, wind_speed: 7 } },
            next_1_hours: { summary: { symbol_code: 'clearsky_day' }, details: { precipitation_amount: 0.2 } },
          },
        },
      ],
    },
  };
}

function mockResponse({ status = 200, payload = providerPayload(), headers = {} } = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: vi.fn().mockResolvedValue(payload),
    headers: {
      get(name) {
        return headers[name] ?? headers[name.toLowerCase()] ?? null;
      },
    },
  };
}

function cachePayload() {
  return JSON.stringify({
    version: 3,
    samples: [
      { time: '2027-05-06T06:00:00Z', temperature: 8, wind: 4, precipitation: 1.2, symbolCode: 'partlycloudy_day' },
      { time: '2027-05-06T12:00:00Z', temperature: 14, wind: 7, precipitation: 0.2, symbolCode: 'clearsky_day' },
    ],
  });
}

describe('weather service', () => {
  it('fetches three local historical days, normalizes them and caches them separately', async () => {
    const db = createDb();
    const fetchImpl = vi.fn().mockResolvedValue(mockResponse({ payload: historyPayload() }));
    const options = { lat: 59, lng: 18, timeZone: 'Europe/Stockholm', dbInstance: db, fetchImpl, now: new Date('2027-05-06T12:00:00Z') };
    const result = await getOpenMeteoWeather(options);
    expect(result.stale).toBe(false);
    expect(result.history.map((day) => day.date)).toEqual(['2027-05-03', '2027-05-04', '2027-05-05']);
    expect(result.history[0]).toMatchObject({
      min_temp: 0, max_temp: 23, precip_mm: 2.4, wind_max: 4,
      periods: { night: 'partlycloudy_night', morning: 'partlycloudy_day', afternoon: 'rain', evening: 'rain' },
    });
    expect(result.forecast.map((day) => day.date)).toEqual([
      '2027-05-06', '2027-05-07', '2027-05-08', '2027-05-09',
      '2027-05-10', '2027-05-11', '2027-05-12', '2027-05-13',
    ]);
    expect(result.forecast[0]).toMatchObject({ min_temp: 0, max_temp: 23, precip_mm: 2.4, wind_max: 4 });
    const url = fetchImpl.mock.calls[0][0];
    expect(url.hostname).toBe('api.open-meteo.com');
    expect(url.searchParams.get('wind_speed_unit')).toBe('ms');
    expect(url.searchParams.get('timeformat')).toBe('unixtime');
    expect(url.searchParams.get('forecast_days')).toBe('10');
    expect(await getOpenMeteoWeather(options)).toEqual(result);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('returns stale historical data on provider failure and reports missing history', async () => {
    const db = createDb();
    const options = { lat: 59, lng: 18, timeZone: 'UTC', dbInstance: db, now: new Date('2027-05-06T12:00:00Z') };
    await getOpenMeteoWeather({ ...options, fetchImpl: vi.fn().mockResolvedValue(mockResponse({ payload: historyPayload() })) });
    const stale = await getOpenMeteoWeather({ ...options, now: new Date('2027-05-06T14:00:00Z'), fetchImpl: vi.fn().mockRejectedValue(new Error('down')) });
    expect(stale.stale).toBe(true);
    expect(stale.history).toHaveLength(3);
    await expect(getOpenMeteoWeather({ ...options, dbInstance: createDb(), fetchImpl: vi.fn().mockResolvedValue(mockResponse({ payload: { hourly: {} } })) }))
      .rejects.toMatchObject({ status: 503 });
    const incomplete = historyPayload();
    incomplete.hourly.temperature_2m[60] = null;
    const partial = await getOpenMeteoWeather({ ...options, dbInstance: createDb(), fetchImpl: vi.fn().mockResolvedValue(mockResponse({ payload: incomplete })) });
    expect(partial.history).toEqual([]);
    expect(partial.forecast).toHaveLength(8);
    await expect(getOpenMeteoWeather({ ...options, now: new Date('2027-05-20T14:00:00Z'), fetchImpl: vi.fn().mockRejectedValue(new Error('down')) }))
      .rejects.toMatchObject({ status: 503 });
  });

  it('accepts a 23-hour historical day across daylight saving time', async () => {
    const payload = historyPayload();
    payload.hourly.time = payload.hourly.time.map((_, hour) => Date.parse('2027-03-25T00:00:00Z') / 1000 + hour * 3600);
    const result = await getOpenMeteoWeather({
      lat: 59, lng: 18, timeZone: 'Europe/Stockholm', dbInstance: createDb(),
      fetchImpl: vi.fn().mockResolvedValue(mockResponse({ payload })), now: new Date('2027-03-30T12:00:00Z'),
    });

    expect(result.history.map((day) => day.date)).toEqual(['2027-03-27', '2027-03-28', '2027-03-29']);
    expect(result.history[1].precip_mm).toBe(2.3);
  });

  it('attributes Open-Meteo precipitation to the preceding hour', async () => {
    const payload = historyPayload();
    payload.hourly.precipitation.fill(0);
    const midnight = payload.hourly.time.indexOf(Date.parse('2027-05-07T00:00:00Z') / 1000);
    payload.hourly.precipitation[midnight] = 5;
    const result = await getOpenMeteoWeather({
      lat: 59, lng: 18, timeZone: 'UTC', dbInstance: createDb(),
      fetchImpl: vi.fn().mockResolvedValue(mockResponse({ payload })), now: new Date('2027-05-06T12:00:00Z'),
    });
    expect(result.forecast[0].precip_mm).toBe(5);
    expect(result.forecast[1].precip_mm).toBe(0);
  });

  it('uses a legacy history-only cache as stale history, not as a forecast', async () => {
    const db = createDb();
    const options = { lat: 59, lng: 18, timeZone: 'UTC', dbInstance: db, now: new Date('2027-05-06T12:00:00Z') };
    await getOpenMeteoWeather({ ...options, fetchImpl: vi.fn().mockResolvedValue(mockResponse({ payload: historyPayload() })) });
    const row = db.prepare('SELECT payload FROM weather_history_cache').get();
    const payload = JSON.parse(row.payload);
    delete payload.version;
    db.prepare('UPDATE weather_history_cache SET payload = ?').run(JSON.stringify(payload));
    const fallback = await getOpenMeteoWeather({ ...options, fetchImpl: vi.fn().mockRejectedValue(new Error('down')) });
    expect(fallback.stale).toBe(true);
    expect(fallback.history).toHaveLength(3);
    expect(fallback.forecast).toEqual([]);
  });

  it('normalizes MET timeseries into a daily summary', () => {
    expect(normalizeWeatherForecast(providerPayload())).toEqual([
      {
        date: '2027-05-06',
        min_temp: 8,
        max_temp: 14,
        precip_mm: 1.4,
        wind_max: 7,
        symbol_code: 'clearsky_day',
        periods: { night: null, morning: 'partlycloudy_day', afternoon: 'clearsky_day', evening: null },
      },
    ]);
  });

  it('returns a live cache hit without calling the provider', async () => {
    const db = createDb();
    db.prepare('INSERT INTO weather_cache (lat, lng, payload, expires_at, last_modified) VALUES (?, ?, ?, ?, ?)')
      .run(59.123, 18.123, cachePayload(), '2099-01-01T00:00:00.000Z', null);
    const fetchImpl = vi.fn();

    const result = await getWeatherForecast({
      lat: 59.1234,
      lng: 18.1234,
      startDate: '2027-05-06',
      endDate: '2027-05-12',
      dbInstance: db,
      fetchImpl,
      now: new Date('2027-05-01T00:00:00Z'),
      userAgent: 'Kvitt test',
    });

    expect(result.forecast.map((day) => day.date)).toEqual(['2027-05-06']);
    expect(result.stale).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('sends If-Modified-Since and handles 304', async () => {
    const db = createDb();
    db.prepare('INSERT INTO weather_cache (lat, lng, payload, expires_at, last_modified) VALUES (?, ?, ?, ?, ?)')
      .run(59.123, 18.123, cachePayload(), '2027-05-01T00:00:00.000Z', 'Wed, 01 Jan 2027 00:00:00 GMT');
    const fetchImpl = vi.fn().mockResolvedValue(mockResponse({
      status: 304,
      headers: { Expires: '2099-01-01T00:00:00Z' },
    }));

    const result = await getWeatherForecast({
      lat: 59.123,
      lng: 18.123,
      startDate: '2027-05-06',
      endDate: '2027-05-12',
      dbInstance: db,
      fetchImpl,
      now: new Date('2027-05-01T00:00:00Z'),
      userAgent: 'Kvitt test',
    });

    expect(result.forecast.map((day) => day.date)).toEqual(['2027-05-06']);
    expect(result.stale).toBe(false);
    expect(fetchImpl.mock.calls[0][1].headers['If-Modified-Since']).toBe('Wed, 01 Jan 2027 00:00:00 GMT');
  });

  it('returns stale cache when the provider is down, otherwise 503', async () => {
    const db = createDb();
    db.prepare('INSERT INTO weather_cache (lat, lng, payload, expires_at, last_modified) VALUES (?, ?, ?, ?, ?)')
      .run(59.123, 18.123, cachePayload(), '2027-05-01T00:00:00.000Z', null);

    const stale = await getWeatherForecast({
      lat: 59.123,
      lng: 18.123,
      startDate: '2027-05-06',
      endDate: '2027-05-12',
      dbInstance: db,
      fetchImpl: vi.fn().mockRejectedValue(new Error('down')),
      now: new Date('2027-05-02T00:00:00Z'),
      userAgent: 'Kvitt test',
    });
    expect(stale.forecast.map((day) => day.date)).toEqual(['2027-05-06']);
    expect(stale.stale).toBe(true);

    const emptyDb = createDb();
    await expect(getWeatherForecast({
      lat: 59,
      lng: 18,
      startDate: '2027-05-06',
      endDate: '2027-05-12',
      dbInstance: emptyDb,
      fetchImpl: vi.fn().mockRejectedValue(new Error('down')),
      now: new Date('2027-05-02T00:00:00Z'),
      userAgent: 'Kvitt test',
    })).rejects.toMatchObject({ status: 503 });
  });

  it('shares one cache entry for places within about 100 m', async () => {
    expect(roundCacheCoordinates(59.12341, 18.12349)).toEqual({ lat: 59.123, lng: 18.123 });
    expect(roundCacheCoordinates(59.12344, 18.12341)).toEqual({ lat: 59.123, lng: 18.123 });
  });

  it('replaces legacy filtered cache entries without making a conditional request', async () => {
    const db = createDb();
    db.prepare('INSERT INTO weather_cache (lat, lng, payload, expires_at, last_modified) VALUES (?, ?, ?, ?, ?)')
      .run(59, 18, JSON.stringify({ version: 2, forecast: [] }), '2099-01-01T00:00:00.000Z', 'Wed, 01 Jan 2027 00:00:00 GMT');
    const fetchImpl = vi.fn().mockResolvedValue(mockResponse());
    const result = await getWeatherForecast({
      lat: 59, lng: 18, startDate: '2027-05-06', endDate: '2027-05-12',
      dbInstance: db, fetchImpl, now: new Date('2027-05-01T00:00:00Z'), userAgent: 'Kvitt test',
    });
    expect(result.forecast).toHaveLength(1);
    expect(fetchImpl.mock.calls[0][1].headers).not.toHaveProperty('If-Modified-Since');
  });

  it('filters a full cached forecast separately for each requested date range', async () => {
    const db = createDb();
    const payload = providerPayload();
    payload.properties.timeseries.push({
      time: '2027-05-07T06:00:00Z',
      data: { instant: { details: { air_temperature: 10, wind_speed: 3 } } },
    });
    const fetchImpl = vi.fn().mockResolvedValue(mockResponse({ payload }));
    const options = { lat: 59, lng: 18, dbInstance: db, fetchImpl, now: new Date('2027-05-01T00:00:00Z'), userAgent: 'Kvitt test' };
    const first = await getWeatherForecast({ ...options, startDate: '2027-05-06', endDate: '2027-05-06' });
    const second = await getWeatherForecast({ ...options, startDate: '2027-05-07', endDate: '2027-05-07' });
    expect(first.forecast.map((day) => day.date)).toEqual(['2027-05-06']);
    expect(second.forecast.map((day) => day.date)).toEqual(['2027-05-07']);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('uses the place time zone for dates and day periods, including daylight saving time', () => {
    const payload = {
      properties: { timeseries: [
        { time: '2027-03-27T23:30:00Z', data: { instant: { details: { air_temperature: 1, wind_speed: 2 } }, next_1_hours: { summary: { symbol_code: 'clearsky_night' } } } },
        { time: '2027-03-28T04:30:00Z', data: { instant: { details: { air_temperature: 3, wind_speed: 2 } }, next_1_hours: { summary: { symbol_code: 'clearsky_day' } } } },
      ] },
    };
    const stockholm = normalizeWeatherForecast(payload, 'Europe/Stockholm');
    expect(stockholm).toHaveLength(1);
    expect(stockholm[0].date).toBe('2027-03-28');
    expect(stockholm[0].periods).toEqual({ night: 'clearsky_night', morning: 'clearsky_day', afternoon: null, evening: null });
    const newYork = normalizeWeatherForecast(payload, 'America/New_York');
    expect(newYork.map((day) => day.date)).toEqual(['2027-03-27', '2027-03-28']);
    expect(newYork[0].periods.evening).toBe('clearsky_night');
  });

  it('chooses a separate representative symbol for each six-hour period', () => {
    const makeEntry = (hour, symbol) => ({
      time: `2027-05-06T${hour}:00:00Z`,
      data: { instant: { details: { air_temperature: 8, wind_speed: 4 } }, next_1_hours: { summary: { symbol_code: symbol } } },
    });
    const payload = { properties: { timeseries: [
      makeEntry('00', 'cloudy'), makeEntry('03', 'clearsky_night'),
      makeEntry('09', 'partlycloudy_day'), makeEntry('15', 'rain'), makeEntry('21', 'cloudy'),
    ] } };
    const [day] = normalizeWeatherForecast(payload, 'UTC');
    expect(day.periods).toEqual({ night: 'clearsky_night', morning: 'partlycloudy_day', afternoon: 'rain', evening: 'cloudy' });
  });

  it('reuses cached samples while applying each place time zone independently', async () => {
    const db = createDb();
    const payload = { properties: { timeseries: [
      { time: '2027-05-06T02:00:00Z', data: { instant: { details: { air_temperature: 5, wind_speed: 1 } }, next_1_hours: { summary: { symbol_code: 'clearsky_night' } } } },
    ] } };
    const fetchImpl = vi.fn().mockResolvedValue(mockResponse({ payload }));
    const options = { lat: 59, lng: 18, dbInstance: db, fetchImpl, now: new Date('2027-05-06T02:00:00Z'), userAgent: 'Kvitt test' };
    const utc = await getWeatherForecast({ ...options, timeZone: 'UTC' });
    const newYork = await getWeatherForecast({ ...options, timeZone: 'America/New_York' });
    expect(utc.forecast[0]).toMatchObject({ date: '2027-05-06', periods: { night: 'clearsky_night' } });
    expect(newYork.forecast[0]).toMatchObject({ date: '2027-05-05', periods: { evening: 'clearsky_night' } });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('calculates sunrise and sunset in the location’s local time', async () => {
    const time = '2026-08-24T10:00:00Z';
    const payload = { properties: { timeseries: [
      { time, data: { instant: { details: { air_temperature: 20, wind_speed: 2 } } } },
    ] } };
    const result = await getWeatherForecast({
      lat: 50.45, lng: 30.52, now: new Date(time), dbInstance: createDb(),
      fetchImpl: vi.fn().mockResolvedValue(mockResponse({ payload })), userAgent: 'Kvitt test',
    });
    expect(result.time_zone).toBe('Europe/Kyiv');
    expect(result.forecast[0]).toMatchObject({ date: '2026-08-24', sunrise: '05:59', sunset: '19:59' });
  });

  it('handles polar day without inventing sunrise or sunset', async () => {
    const time = '2027-06-21T12:00:00Z';
    const payload = { properties: { timeseries: [
      { time, data: { instant: { details: { air_temperature: 5, wind_speed: 2 } } } },
    ] } };
    const result = await getWeatherForecast({
      lat: 78.2232, lng: 15.6469, now: new Date(time), dbInstance: createDb(),
      fetchImpl: vi.fn().mockResolvedValue(mockResponse({ payload })), userAgent: 'Kvitt test',
    });
    expect(result.forecast[0]).toMatchObject({ sunrise: null, sunset: null });
  });

  it('uses the correct calendar day for sunrise and sunset near the date line', async () => {
    const time = '2027-01-02T00:00:00Z';
    const payload = { properties: { timeseries: [
      { time, data: { instant: { details: { air_temperature: 25, wind_speed: 2 } } } },
    ] } };
    const result = await getWeatherForecast({
      lat: 1.8721, lng: -157.4278, now: new Date(time), dbInstance: createDb(),
      fetchImpl: vi.fn().mockResolvedValue(mockResponse({ payload })), userAgent: 'Kvitt test',
    });
    expect(result.time_zone).toBe('Pacific/Kiritimati');
    expect(result.forecast[0]).toMatchObject({
      date: '2027-01-02', sunrise: expect.stringMatching(/^0[567]:\d{2}$/u), sunset: expect.stringMatching(/^1[789]:\d{2}$/u),
    });
  });
});
