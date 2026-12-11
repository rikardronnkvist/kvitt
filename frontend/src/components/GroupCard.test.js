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
