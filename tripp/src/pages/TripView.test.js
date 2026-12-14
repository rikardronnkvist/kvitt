import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('opens weather from the first three places', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { PlaceWeatherIcon } = await server.ssrLoadModule('/src/pages/TripView.jsx');
    let opened = false;
    const props = { name: 'Plats', onOpenWeather: () => { opened = true; } };
    const render = (index) => renderToStaticMarkup(React.createElement(PlaceWeatherIcon, { ...props, index }));
    for (const index of [0, 1, 2]) assert.match(render(index), /<button[^>]+aria-label="Visa väderprognos för Plats"/u);
    assert.equal(render(3), '');
    PlaceWeatherIcon({ ...props, index: 0 }).props.onClick();
    assert.equal(opened, true);
  } finally {
    await server.close();
  }
});

test('shares a place with the native share sheet or copies a coordinates link', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { sharePlace } = await server.ssrLoadModule('/src/pages/TripView.jsx');
    const place = { name: 'Plats', lat: 59.12345, lng: -18.12345 };
    const url = 'https://www.google.com/maps/search/?api=1&query=59.12345%2C-18.12345';
    let shared;
    const native = { share: async (data) => { shared = data; }, clipboard: { writeText: () => assert.fail('must not copy when sharing') } };
    assert.equal(await sharePlace(place, native), 'shared');
    assert.deepEqual(shared, { title: 'Plats', text: 'Plats', url });
    let copied;
    assert.equal(await sharePlace(place, { clipboard: { writeText: async (text) => { copied = text; } } }), 'copied');
    assert.equal(copied, url);
    assert.equal(await sharePlace(place, { share: async () => { throw Object.assign(new Error('cancelled'), { name: 'AbortError' }); } }), 'cancelled');
    await assert.rejects(sharePlace(place, { share: async () => { throw new Error('failed'); } }), /failed/u);
    await assert.rejects(sharePlace(place, {}), /Clipboard unavailable/u);
    await assert.rejects(sharePlace(place, { clipboard: { writeText: async () => { throw new Error('denied'); } } }), /denied/u);
  } finally {
    await server.close();
  }
});

test('overview weather shows only today for the main destination and handles missing forecasts', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { OverviewWeatherCard } = await server.ssrLoadModule('/src/pages/TripView.jsx');
    const day = (date, max_temp) => ({ date, min_temp: 0, max_temp, precip_mm: 0, wind_max: 2, periods: {} });
    const render = (data) => renderToStaticMarkup(React.createElement(OverviewWeatherCard, { data }));
    const markup = render({
      place: { name: 'Huvudplatsen' },
      weather: {
        today: '2026-12-14',
        forecast: [day('2026-12-13', 1), day('2026-12-14', 7), day('2026-12-15', 12)],
        open_meteo_forecast: [day('2026-12-14', 8), day('2026-12-15', 13)],
      },
    });
    assert.match(markup, /Huvudplatsen/u);
    assert.doesNotMatch(markup, /Visa vädret/u);
    assert.match(markup, /Yr \/ MET Norway.*7°.*Open-Meteo.*8°/u);
    assert.doesNotMatch(markup, /12°|13°|Söndag 13 dec|Tisdag 15 dec/u);
    assert.match(render({ place: { name: 'Huvudplatsen' }, weather: { today: '2026-12-14', forecast: [] } }), /Ingen väderprognos för idag/u);
    assert.match(render({ place: { name: 'Huvudplatsen' }, error: 'Testfel' }), /Testfel/u);
    assert.equal(render({ empty: true }), '');
  } finally {
    await server.close();
  }
});
