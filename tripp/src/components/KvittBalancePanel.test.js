import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('shows every Kvitt member balance, including zero, without debt bars after settlement', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { default: KvittBalancePanel } = await server.ssrLoadModule('/src/components/KvittBalancePanel.jsx');
    const balances = [
      { id: 2, full_name: 'Erik', balance: -50 },
      { id: 3, full_name: 'Olle', balance: 0 },
      { id: 1, full_name: 'Anna', balance: 50 },
    ];
    const render = (members) => renderToStaticMarkup(React.createElement(KvittBalancePanel, { balances: members, people: new Map() }));
    const markup = render(balances);
    const rows = [...markup.matchAll(/<li\b[^>]*>(.*?)<\/li>/g)].map((match) => match[1]);
    assert.equal(rows.length, 3);
    assert.match(rows[0], /Anna.*>50\s*kr</u);
    assert.match(rows[1], /Erik.*>(?:-|\u2212)50\s*kr</u);
    assert.match(rows[2], /Olle.*>0\s*kr</u);
    const settled = render(balances.map((member) => ({ ...member, balance: 0 })));
    assert.doesNotMatch(settled, /background:var\(--(?:yes|no)\)/);
    assert.doesNotMatch(settled, /NaN|Infinity/);
  } finally {
    await server.close();
  }
});
