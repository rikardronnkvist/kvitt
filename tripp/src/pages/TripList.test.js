import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('trip cards show proposal and archive badges, but no badge for confirmed trips', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { TripRow } = await server.ssrLoadModule('/src/pages/TripList.jsx');
    const render = (overrides) => renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(TripRow, {
        trip: { id: 1, slug: 'testresa', name: 'Testresa', participant_count: 2, ...overrides },
      })),
    );
    const proposal = render({ status: 'proposal' });
    const confirmed = render({ status: 'confirmed' });
    assert.match(proposal, /<span[^>]*>Förslag<\/span>/);
    assert.doesNotMatch(confirmed, /Förslag|Arkiverad/);
    assert.doesNotMatch(render({ status: 'proposal', area: 'Tidigare område' }), /Tidigare område/);
    for (const status of ['proposal', 'confirmed']) {
      const archived = render({ status, archived_at: '2026-12-12' });
      assert.match(archived, /<span[^>]*>Arkiverad<\/span>/);
      assert.doesNotMatch(archived, /Förslag/);
      assert.match(archived, /background:#374151/);
      assert.match(archived, /text-gray-300/);
      assert.match(archived, /href="\/trips\/testresa"/);
    }
  } finally {
    await server.close();
  }
});
