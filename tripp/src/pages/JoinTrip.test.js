import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('renders invitation Markdown and participants without a duplicate date list', async () => {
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
    assert.match(markup, /2 anmälda hittills/u);
    assert.doesNotMatch(markup, /Datumförslag|17–21 feb|24–28 feb/u);
    const empty = renderToStaticMarkup(React.createElement(InviteSummary, { invite: { ...invite, description: '', date_options: [] } }));
    assert.doesNotMatch(empty, /<ul|markdown-text|Datumförslag/u);
  } finally {
    await server.close();
  }
});

test('shows date answers unless the invitee is not interested', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { InviteDateVotes } = await server.ssrLoadModule('/src/pages/JoinTrip.jsx');
    const options = [
      { id: 1, start_date: '2027-02-17', end_date: '2027-02-21', note: 'Sportlov' },
      { id: 2, start_date: '2027-02-24', end_date: '2027-02-28' },
    ];
    const render = (interest, dates = options) => renderToStaticMarkup(React.createElement(InviteDateVotes, {
      options: dates, interest, dateVotes: { 1: 'yes' }, onChange: () => {},
    }));
    for (const interest of [null, 'yes', 'maybe']) {
      const markup = render(interest);
      assert.match(markup, /Vilka datum passar dig/);
      assert.match(markup, /ons–sön · 5 dagar · Sportlov/u);
      assert.equal((markup.match(/role="group"/g) ?? []).length, 2);
      assert.match(markup, /aria-pressed="true"[^>]*>Passar<\/button>/);
    }
    assert.equal(render('no'), '');
    for (const interest of ['yes', 'no']) {
      const single = render(interest, options.slice(0, 1));
      assert.match(single, /17–21 feb/u);
      assert.match(single, /ons–sön · 5 dagar · Sportlov/u);
      assert.doesNotMatch(single, /role="group"/u);
    }
    assert.equal(render('yes', []), '');
  } finally {
    await server.close();
  }
});
