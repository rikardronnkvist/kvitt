import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('shows daily weather with distinct period symbols and measurements', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { default: WeatherForecast } = await server.ssrLoadModule('/src/components/WeatherForecast.jsx');
    const markup = renderToStaticMarkup(React.createElement(WeatherForecast, {
      today: '2026-12-12',
      forecast: [{
        date: '2026-12-12', min_temp: -10, max_temp: -6, precip_mm: 2.8, wind_max: 4,
        sunrise: '09:14', sunset: '14:44',
        periods: { night: 'clearsky_night', morning: 'partlycloudy_day', afternoon: 'rain', evening: null },
      }, {
        date: '2026-12-13', min_temp: -8, max_temp: -3, precip_mm: 0, wind_max: 2,
        sunrise: '09:20', sunset: '14:40', periods: {},
      }],
      openMeteoForecast: [{
        date: '2026-12-12', min_temp: -12, max_temp: -4, precip_mm: 5, wind_max: 6,
        periods: { night: 'snow', morning: 'cloudy', afternoon: 'rain', evening: 'fog' },
      }],
    }));
    assert.match(markup, /Idag 12 dec/u);
    assert.equal((markup.match(/aria-current="date"/gu) ?? []).length, 1);
    assert.match(markup, /aria-current="date"[^>]*border-\[var\(--trip-color\)\][^>]*><p[^>]*>Idag 12 dec/u);
    for (const text of ['Natt', 'Morgon', 'Eftermiddag', 'Kväll', 'Högsta / lägsta']) assert.ok(markup.includes(text));
    for (const label of ['Klart', 'Växlande molnighet', 'Regn', 'Väderuppgift saknas']) assert.ok(markup.includes(`aria-label="${label}"`));
    assert.match(markup, /[-−]6°/u);
    assert.match(markup, /[-−]10°/u);
    assert.match(markup, /2,8 mm/u);
    assert.match(markup, /4 m\/s/u);
    assert.match(markup, /Idag 12 dec.*Yr \/ MET Norway.*2,8 mm.*Open-Meteo.*5 mm.*Söndag 13 dec/u);
    assert.match(markup, /Söndag 13 dec.*Yr \/ MET Norway.*Open-Meteo.*Ingen prognos för dagen/u);
    assert.match(markup, /Soluppgång.*09:14/u);
    assert.match(markup, /Solnedgång.*14:44/u);
    assert.ok(markup.indexOf('Söndag 13 dec.') < markup.indexOf('Soluppgång'));
    assert.equal((markup.match(/Soluppgång/gu) ?? []).length, 1);
    assert.doesNotMatch(markup, /09:20|14:40/u);
    assert.match(markup, /justify-center[^"]*gap-x-4/u);
    const polar = renderToStaticMarkup(React.createElement(WeatherForecast, {
      today: '2026-12-12', forecast: [{ date: '2026-12-12', min_temp: -10, max_temp: -6, precip_mm: 0, wind_max: 4, sunrise: null, sunset: null }],
    }));
    assert.match(polar, /Soluppgång Ingen/u);
    assert.match(polar, /Solnedgång Ingen/u);
  } finally {
    await server.close();
  }
});

test('shows three past days and three future days by default with an expand control', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { default: WeatherForecast } = await server.ssrLoadModule('/src/components/WeatherForecast.jsx');
    const forecast = Array.from({ length: 9 }, (_, index) => ({
      date: `2026-12-${String(9 + index).padStart(2, '0')}`,
      min_temp: 0, max_temp: 5, precip_mm: 0, wind_max: 2, periods: {},
      ...(index === 3 ? { sunrise: '09:14', sunset: '14:44' } : {}),
    }));
    const markup = renderToStaticMarkup(React.createElement(WeatherForecast, { today: '2026-12-12', forecast }));
    assert.equal((markup.match(/class="m-0 text-sm font-semibold"/gu) ?? []).length, 7);
    assert.equal((markup.match(/saturate-50/gu) ?? []).length, 3);
    assert.match(markup, /saturate-50"><p[^>]*>Onsdag 9 dec/u);
    assert.match(markup, /aria-current="date"[^>]*><p[^>]*>Idag 12 dec/u);
    assert.match(markup, /border-transparent bg-\[var\(--surface\)\]"><p[^>]*>Söndag 13 dec/u);
    assert.match(markup, /Visa fler dagar/u);
    assert.match(markup, /aria-expanded="false"/u);
    assert.match(markup, /Soluppgång.*09:14/u);
    assert.doesNotMatch(markup, /Onsdag 16 dec/u);
  } finally {
    await server.close();
  }
});

test('shows Open-Meteo forecast and today’s sun times when Yr is unavailable', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { default: WeatherForecast } = await server.ssrLoadModule('/src/components/WeatherForecast.jsx');
    const markup = renderToStaticMarkup(React.createElement(WeatherForecast, {
      today: '2026-12-12',
      forecast: [{ date: '2026-12-11', min_temp: 0, max_temp: 1, precip_mm: 0, wind_max: 2 }],
      openMeteoForecast: [{ date: '2026-12-12', min_temp: 2, max_temp: 7, precip_mm: 3, wind_max: 4, sunrise: '09:14', sunset: '14:44' }],
    }));
    assert.match(markup, /Fredag 11 dec.*Open-Meteo.*Idag 12 dec.*Yr \/ MET Norway.*Ingen prognos för dagen.*Open-Meteo.*7°/u);
    assert.match(markup, /Soluppgång.*09:14/u);
  } finally {
    await server.close();
  }
});
