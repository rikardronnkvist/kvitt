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
    }));
    assert.match(markup, /Idag 12 dec/u);
    for (const text of ['Natt', 'Morgon', 'Eftermiddag', 'Kväll', 'Högsta / lägsta']) assert.ok(markup.includes(text));
    for (const label of ['Klart', 'Växlande molnighet', 'Regn', 'Väderuppgift saknas']) assert.ok(markup.includes(`aria-label="${label}"`));
    assert.match(markup, /[-−]6°/u);
    assert.match(markup, /[-−]10°/u);
    assert.match(markup, /2,8 mm/u);
    assert.match(markup, /4 m\/s/u);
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
