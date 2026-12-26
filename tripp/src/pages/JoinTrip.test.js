import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('renders invitation Markdown and each date option on a separate row', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { InviteSummary } = await server.ssrLoadModule('/src/pages/JoinTrip.jsx');
    const invite = {
      name: 'Testresa',
      description: '## Rubrik\n\n**Viktigt**',
      date_options: [
        { start_date: '2027-02-17', end_date: '2027-02-21' },
        { start_date: '2027-02-24', end_date: '2027-02-28' },
      ],
      created_by_name: 'Anna',
      participant_count: 2,
    };
    const markup = renderToStaticMarkup(React.createElement(InviteSummary, { invite }));
    assert.match(markup, /<h2>Rubrik<\/h2>/u);
    assert.match(markup, /<strong>Viktigt<\/strong>/u);
    assert.match(markup, /<\/div><\/div><div class="card flex flex-col gap-2 p-5">.*Datumförslag.*2 anmälda hittills/su);
    assert.match(markup, /<h2[^>]*>Datumförslag<\/h2>/u);
    const rows = [...markup.matchAll(/<li\b[^>]*>(.*?)<\/li>/gs)].map((match) => match[1]);
    assert.equal(rows.length, 2);
    assert.match(rows[0], /17–21 feb/u);
    assert.match(rows[1], /24–28 feb/u);
    const empty = renderToStaticMarkup(React.createElement(InviteSummary, { invite: { ...invite, description: '', date_options: [] } }));
    assert.doesNotMatch(empty, /<ul|markdown-text|Datumförslag/u);
  } finally {
    await server.close();
  }
});
