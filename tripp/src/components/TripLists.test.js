import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('selects and manages lists in activity order, respecting read-only access', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { TripListOptions } = await server.ssrLoadModule('/src/components/TripLists.jsx');
    const lists = [
      { id: 2, name: 'Senaste', items: [{ checked: false }, { checked: true }] },
      { id: 1, name: 'Äldre', items: [] },
    ];
    let selected;
    const props = { lists, selectedId: 1, onSelect: (id) => { selected = id; } };
    const markup = renderToStaticMarkup(React.createElement(TripListOptions, props));
    assert.match(markup, /aria-pressed="false".*Senaste<\/span> \(1\).*aria-pressed="true".*Äldre<\/span> \(0\)/u);
    assert.match(markup, /aria-label="Byt namn på Senaste"/u);
    assert.match(markup, /aria-label="Ta bort Äldre"/u);
    TripListOptions(props).props.children[0].props.children[0].props.onClick();
    assert.equal(selected, 2);
    const readOnly = renderToStaticMarkup(React.createElement(TripListOptions, { ...props, readOnly: true }));
    assert.doesNotMatch(readOnly, /Byt namn|Ta bort/u);
  } finally {
    await server.close();
  }
});

test('shows who checked an item and keeps archived items read-only', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { ListItemRow } = await server.ssrLoadModule('/src/components/TripLists.jsx');
    const item = { id: 1, text: 'Kaffe', checked: true, checked_by: { id: 3, full_name: 'Lisa Test' } };
    const render = (props) => renderToStaticMarkup(React.createElement(ListItemRow, { item, ...props }));
    const editable = render({ readOnly: false, busy: false });
    assert.match(editable, /checked=""/u);
    assert.match(editable, /Kaffe<\/span>.*<\/label>.*<span class="break-words text-right text-xs text-secondary">Lisa Test<\/span>/u);
    assert.doesNotMatch(editable, /aria-label="Redigera Kaffe"/u);
    assert.match(editable, /aria-label="Ta bort Kaffe"/u);
    const outstanding = render({ item: { ...item, checked: false }, readOnly: false, busy: false });
    assert.match(outstanding, /aria-label="Redigera Kaffe"/u);
    assert.doesNotMatch(outstanding, /Lisa Test/u);
    const readOnly = render({ readOnly: true, busy: false });
    assert.match(readOnly, /disabled=""/u);
    assert.doesNotMatch(readOnly, /Redigera Kaffe|Ta bort Kaffe/u);
    const deleted = renderToStaticMarkup(React.createElement(ListItemRow, { item: { ...item, checked_by: null }, readOnly: true }));
    assert.match(deleted, /Tidigare användare/u);
  } finally {
    await server.close();
  }
});

test('deletes completed items directly and confirms outstanding items', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  const previousWindow = globalThis.window;
  try {
    const { ListItemRow } = await server.ssrLoadModule('/src/components/TripLists.jsx');
    let confirmed = 0;
    let answer = false;
    const deleted = [];
    globalThis.window = { confirm: () => { confirmed += 1; return answer; } };
    const clickDelete = (item) => {
      const row = ListItemRow({ item, onDelete: (value) => deleted.push(value.id) });
      row.props.children[1].props.children[0].props.children[1].props.children[1].props.onClick();
    };

    clickDelete({ id: 1, text: 'Kaffe', checked: true });
    assert.deepEqual(deleted, [1]);
    assert.equal(confirmed, 0);

    clickDelete({ id: 2, text: 'Te', checked: false });
    assert.deepEqual(deleted, [1]);
    assert.equal(confirmed, 1);

    answer = true;
    clickDelete({ id: 2, text: 'Te', checked: false });
    assert.deepEqual(deleted, [1, 2]);
    assert.equal(confirmed, 2);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    await server.close();
  }
});

test('reorders checked and unchecked items separately without losing their other positions', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { isReactivateDrop, reorderListItems } = await server.ssrLoadModule('/src/components/TripLists.jsx');
    const items = [
      { id: 1, checked: false }, { id: 2, checked: true },
      { id: 3, checked: false }, { id: 4, checked: true }, { id: 5, checked: false },
    ];
    assert.deepEqual(reorderListItems(items, 5, 1), [5, 2, 1, 4, 3]);
    assert.deepEqual(reorderListItems(items, 4, 2), [1, 4, 3, 2, 5]);
    assert.equal(reorderListItems(items, 1, 2), null);
    assert.equal(reorderListItems(items, 1, 1), null);
    assert.equal(reorderListItems(items, 1, 99), null);
    assert.equal(isReactivateDrop(items, 2, 1), true);
    assert.equal(isReactivateDrop(items, 2, 'outstanding-drop-zone'), true);
    assert.equal(isReactivateDrop(items, 1, 2), false);
    assert.equal(isReactivateDrop(items, 2, 4), false);
    assert.equal(isReactivateDrop(items, 2, 99), false);
  } finally {
    await server.close();
  }
});
