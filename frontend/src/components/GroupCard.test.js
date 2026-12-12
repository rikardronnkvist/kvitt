import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('only trip-linked group cards show the Tripp icon', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { default: GroupCard } = await server.ssrLoadModule('/src/components/GroupCard.jsx');
    const group = { id: 1, name: 'Testgrupp', member_count: 1, has_linked_trip: true };
    const linked = renderToStaticMarkup(React.createElement(GroupCard, { group, onOpen() {} }));
    const ordinary = renderToStaticMarkup(React.createElement(GroupCard, { group: { ...group, has_linked_trip: false }, onOpen() {} }));
    assert.match(linked, /<img[^>]*src="\/tripp-icon\.png"[^>]*alt="Kopplad till en resa i Tripp"/);
    assert.match(linked, /<h3[^>]*><img[^>]*tripp-icon\.png[^>]*><span[^>]*>Testgrupp<\/span>/);
    assert.doesNotMatch(ordinary, /tripp-icon\.png/);
  } finally {
    await server.close();
  }
});

test('group cards use surface-based theme colors while archived cards stay gray', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { default: GroupCard } = await server.ssrLoadModule('/src/components/GroupCard.jsx');
    const render = (overrides) => renderToStaticMarkup(React.createElement(GroupCard, {
      group: { id: 1, name: 'Testgrupp', member_count: 1, ...overrides },
      onOpen() {},
    }));
    for (const [theme_color, base] of [[undefined, '#4F6D8A'], ['mustard-gold', '#B38A2E']]) {
      const active = render({ theme_color });
      assert.ok(active.includes(`background:color-mix(in srgb, ${base} 18%, var(--app-surface-strong))`));
      assert.equal(active.split(`border-color:color-mix(in srgb, ${base} 45%, var(--border-subtle))`).length - 1, 2);
      assert.match(active, /class="[^"]*\bborder\b[^"]*"/);
      const archived = render({ theme_color, archived_at: '2026-12-12' });
      assert.match(archived, /background:#374151;border-color:#4b5563/);
      assert.match(archived, /background:#6b7280/);
      assert.doesNotMatch(archived, /color-mix|Din balans/);
    }
  } finally {
    await server.close();
  }
});
