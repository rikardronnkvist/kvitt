import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import {
  getWeatherForecast,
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
  `.replace('lng REAL NOT NOT NULL', 'lng REAL NOT NULL'));
  return db;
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

describe('weather service', () => {
  it('normalizes MET timeseries into a daily summary', () => {
    expect(normalizeWeatherForecast(providerPayload())).toEqual([
      {
        date: '2027-05-06',
        min_temp: 8,
        max_temp: 14,
        precip_mm: 1.4,
        wind_max: 7,
        symbol_code: 'clearsky_day',
      },
    ]);
  });

  it('returns a live cache hit without calling the provider', async () => {
    const db = createDb();
    db.prepare('INSERT INTO weather_cache (lat, lng, payload, expires_at, last_modified) VALUES (?, ?, ?, ?, ?)')
      .run(59.123, 18.123, JSON.stringify({ version: 2, forecast: [{ date: '2027-05-06' }] }), '2099-01-01T00:00:00.000Z', null);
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

    expect(result).toEqual({ forecast: [{ date: '2027-05-06' }], stale: false });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('sends If-Modified-Since and handles 304', async () => {
    const db = createDb();
    db.prepare('INSERT INTO weather_cache (lat, lng, payload, expires_at, last_modified) VALUES (?, ?, ?, ?, ?)')
      .run(59.123, 18.123, JSON.stringify({ version: 2, forecast: [{ date: '2027-05-06' }] }), '2027-05-01T00:00:00.000Z', 'Wed, 01 Jan 2027 00:00:00 GMT');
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

    expect(result).toEqual({ forecast: [{ date: '2027-05-06' }], stale: false });
    expect(fetchImpl.mock.calls[0][1].headers['If-Modified-Since']).toBe('Wed, 01 Jan 2027 00:00:00 GMT');
  });

  it('returns stale cache when the provider is down, otherwise 503', async () => {
    const db = createDb();
    db.prepare('INSERT INTO weather_cache (lat, lng, payload, expires_at, last_modified) VALUES (?, ?, ?, ?, ?)')
      .run(59.123, 18.123, JSON.stringify({ version: 2, forecast: [{ date: '2027-05-06' }] }), '2027-05-01T00:00:00.000Z', null);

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
    expect(stale).toEqual({ forecast: [{ date: '2027-05-06' }], stale: true });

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
      .run(59, 18, '[]', '2099-01-01T00:00:00.000Z', 'Wed, 01 Jan 2027 00:00:00 GMT');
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
});
