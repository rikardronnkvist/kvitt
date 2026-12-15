import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('shows proposal navigation with only Kvitt disabled and preserves settings permissions', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { TripBottomNav } = await server.ssrLoadModule('/src/pages/TripView.jsx');
    const render = (props) => renderToStaticMarkup(React.createElement(TripBottomNav, {
      activeView: 'overview', isProposal: true, canAccessSettings: true, onSelect: () => {}, ...props,
    }));
    const proposal = render({});
    for (const label of ['Översikt', 'Listor', 'Platser', 'Väder', 'Inställningar']) {
      assert.match(proposal, new RegExp(`<button(?![^>]*disabled)[^>]*>(?:(?!<\\/button>).)*${label}<\\/button>`, 'u'));
    }
    assert.match(proposal, /<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Kvitt<\/button>/u);
    const notInterested = render({ notInterested: true });
    for (const label of ['Listor', 'Platser', 'Väder']) {
      assert.match(notInterested, new RegExp(`<button[^>]*disabled=""[^>]*>(?:(?!<\\/button>).)*${label}<\\/button>`, 'u'));
      assert.doesNotMatch(render({ isProposal: false, notInterested: true }), new RegExp(`<button[^>]*disabled=""[^>]*>(?:(?!<\\/button>).)*${label}<\\/button>`, 'u'));
    }
    for (const label of ['Översikt', 'Inställningar']) {
      assert.match(notInterested, new RegExp(`<button(?![^>]*disabled)[^>]*>(?:(?!<\\/button>).)*${label}<\\/button>`, 'u'));
    }
    assert.doesNotMatch(render({ isProposal: false }), /<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Kvitt<\/button>/u);
    for (const isProposal of [true, false]) {
      const archived = render({ isProposal, isWeatherDisabled: true });
      assert.match(archived, /<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Väder<\/button>/u);
      for (const label of ['Översikt', 'Listor', 'Platser']) {
        assert.match(archived, new RegExp(`<button(?![^>]*disabled)[^>]*>(?:(?!<\\/button>).)*${label}<\\/button>`, 'u'));
      }
    }
    assert.doesNotMatch(render({ canAccessSettings: false }), /Inställningar/u);
  } finally {
    await server.close();
  }
});

test('opens weather only for selected places', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { PlaceWeatherIcon } = await server.ssrLoadModule('/src/pages/TripView.jsx');
    let opened = false;
    const props = { name: 'Plats', onOpenWeather: () => { opened = true; } };
    const render = (showWeather) => renderToStaticMarkup(React.createElement(PlaceWeatherIcon, { ...props, showWeather }));
    assert.match(render(true), /<button[^>]+aria-label="Visa väderprognos för Plats"/u);
    assert.equal(render(false), '');
    assert.match(renderToStaticMarkup(React.createElement(PlaceWeatherIcon, { ...props, showWeather: true, onOpenWeather: undefined })), /disabled=""/u);
    PlaceWeatherIcon({ ...props, showWeather: true }).props.onClick();
    assert.equal(opened, true);
  } finally {
    await server.close();
  }
});

test('marks the selected main destination', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { MainDestinationIcon } = await server.ssrLoadModule('/src/pages/TripView.jsx');
    const render = (isMain) => renderToStaticMarkup(React.createElement(MainDestinationIcon, { isMain }));
    assert.match(render(true), /role="img" aria-label="Huvudresmål"/u);
    assert.doesNotMatch(render(false), /Huvudresmål/u);
  } finally {
    await server.close();
  }
});

test('allows independent place choices and prevents selecting a fourth forecast', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { PlaceOptions } = await server.ssrLoadModule('/src/pages/TripView.jsx');
    let updated;
    const draft = { show_weather: false, is_main: false, name: 'Plats' };
    const props = { draft, weatherCount: 3, totalWeatherCount: 3, onChange: (value) => { updated = value; } };
    const render = (overrides) => renderToStaticMarkup(React.createElement(PlaceOptions, { ...props, ...overrides }));
    assert.match(render({}), /type="checkbox"[^>]*disabled=""/u);
    assert.match(render({}), /id="place-weather-limit"[^>]*>Väderprognos kan visas för högst tre platser\./u);
    assert.doesNotMatch(render({ weatherCount: 2, totalWeatherCount: 2 }), /id="place-weather-limit"/u);
    assert.match(render({ draft: { ...draft, show_weather: true }, weatherCount: 2, totalWeatherCount: 3 }), /id="place-weather-limit"/u);
    assert.doesNotMatch(render({ weatherCount: 2 }), /type="checkbox"[^>]*disabled=""/u);
    assert.doesNotMatch(render({ draft: { ...draft, show_weather: true } }), /type="checkbox"[^>]*disabled=""/u);
    const controls = PlaceOptions(props).props.children;
    controls[0].props.children[0].props.onChange({ target: { checked: true } });
    assert.deepEqual(updated, { ...draft, show_weather: true });
    controls[2].props.children[0].props.onChange({ target: { checked: true } });
    assert.deepEqual(updated, { ...draft, is_main: true });
    controls[2].props.children[0].props.onChange({ target: { checked: false } });
    assert.deepEqual(updated, { ...draft, is_main: false });
    assert.match(render({ draft: { ...draft, is_main: true }, isCurrentMain: true }), /type="checkbox"[^>]*disabled=""[^>]*aria-describedby="place-main-hint"/u);
    assert.match(render({ draft: { ...draft, is_main: true }, isCurrentMain: true }), /Välj en annan plats som huvudresmål/u);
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
