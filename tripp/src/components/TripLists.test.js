import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('shows who checked an item and keeps archived items read-only', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { ListItemRow } = await server.ssrLoadModule('/src/components/TripLists.jsx');
    const item = { id: 1, text: 'Kaffe', checked: true, checked_by: { id: 3, full_name: 'Lisa Test' } };
    const render = (props) => renderToStaticMarkup(React.createElement(ListItemRow, { item, ...props }));
    const editable = render({ readOnly: false, busy: false });
    assert.match(editable, /checked=""/u);
    assert.match(editable, /Lisa Test/u);
    assert.match(editable, /aria-label="Redigera Kaffe"/u);
    const readOnly = render({ readOnly: true, busy: false });
    assert.match(readOnly, /disabled=""/u);
    assert.doesNotMatch(readOnly, /Redigera Kaffe|Ta bort Kaffe/u);
    const deleted = renderToStaticMarkup(React.createElement(ListItemRow, { item: { ...item, checked_by: null }, readOnly: true }));
    assert.match(deleted, /Tidigare användare/u);
  } finally {
    await server.close();
  }
});

test('reorders checked and unchecked items separately without losing their other positions', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { reorderListItems } = await server.ssrLoadModule('/src/components/TripLists.jsx');
    const items = [
      { id: 1, checked: false }, { id: 2, checked: true },
      { id: 3, checked: false }, { id: 4, checked: true }, { id: 5, checked: false },
    ];
    assert.deepEqual(reorderListItems(items, 5, 1), [5, 2, 1, 4, 3]);
    assert.deepEqual(reorderListItems(items, 4, 2), [1, 4, 3, 2, 5]);
    assert.equal(reorderListItems(items, 1, 2), null);
    assert.equal(reorderListItems(items, 1, 1), null);
    assert.equal(reorderListItems(items, 1, 99), null);
  } finally {
    await server.close();
  }
});
