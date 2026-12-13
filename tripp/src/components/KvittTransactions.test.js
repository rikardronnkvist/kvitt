import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('shows the ten latest expenses and settlements and indicates when more exist', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { KvittTransactionList } = await server.ssrLoadModule('/src/components/KvittTransactions.jsx');
    const render = (expenses, settlements = []) => renderToStaticMarkup(React.createElement(KvittTransactionList, { expenses, settlements }));
    const expenses = Array.from({ length: 10 }, (_, index) => ({
      id: index + 1,
      title: `Utgift ${index + 1}`,
      amount: 100,
      paid_by_user_id: 1,
      paid_by_full_name: 'Anna',
      paid_by_initials: 'AN',
      paid_by_avatar_url: '/avatars/anna.png',
      category_icon: 'car',
      notes: 'Bilresa',
      splits: [
        { user_id: 1, full_name: 'Anna', initials: 'AN', avatar_url: '/avatars/anna.png' },
        { user_id: 2, full_name: 'Erik', initials: 'ER', avatar_url: '/avatars/erik.png' },
      ],
      occurred_at: `2026-12-${String(index + 1).padStart(2, '0')}T12:00:00Z`,
      created_at: `2026-12-${String(index + 1).padStart(2, '0')}T12:00:00Z`,
    }));
    const settlement = { id: 1, payer_full_name: 'Erik', receiver_full_name: 'Anna', payer_avatar_url: '/avatars/erik.png', receiver_avatar_url: '/avatars/anna.png', amount: 50, settled_at: '2026-12-11 12:00:00' };
    const empty = render([]);
    assert.match(empty, /Inga transaktioner ännu/u);
    assert.doesNotMatch(empty, /Resten finns i Kvitt/u);

    const ten = render(expenses);
    assert.equal((ten.match(/<li\b/gu) ?? []).length, 10);
    assert.doesNotMatch(ten, /Resten finns i Kvitt/u);
    assert.ok(ten.indexOf('Utgift 10') < ten.indexOf('Utgift 1</h3>'));
    assert.match(ten, /lucide-car/u);
    assert.match(ten, /Bilresa/u);
    assert.match(ten, /title="Anna"/u);
    assert.match(ten, /src="\/avatars\/erik\.png"/u);
    const firstExpense = ten.match(/<li\b[^>]*>.*?<\/li>/u)[0];
    assert.equal((firstExpense.match(/title="Anna"/gu) ?? []).length, 2);
    assert.equal((firstExpense.match(/title="Erik"/gu) ?? []).length, 1);
    assert.match(render([{ ...expenses[0], category_icon: 'unknown' }]), /lucide-shapes/u);

    const eleven = render(expenses, [settlement]);
    assert.equal((eleven.match(/<li\b/gu) ?? []).length, 10);
    assert.match(eleven, /Kvittat: från Erik till Anna/u);
    assert.ok(eleven.indexOf('Kvittat: från Erik') < eleven.indexOf('Utgift 10'));
    assert.doesNotMatch(eleven, /Utgift 1<\/h3>/u);
    assert.match(eleven, /lucide-hand-coins/u);
    assert.match(eleven, /Visar de 10 senaste transaktionerna\. Resten finns i Kvitt\./u);
  } finally {
    await server.close();
  }
});
