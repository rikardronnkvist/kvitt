import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('allows recovery links for accounts without passkeys but not placeholders', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { AdminUserRecoveryButton } = await server.ssrLoadModule('/src/pages/Admin.jsx');
    const render = (props) => renderToStaticMarkup(React.createElement(AdminUserRecoveryButton, { userId: 1, ...props }));
    assert.doesNotMatch(render({ isPlaceholder: false }), /disabled=""/u);
    assert.match(render({ isPlaceholder: true }), /disabled=""/u);
    assert.match(render({ isGenerating: true }), /disabled=""/u);
    assert.match(render({ isBusy: true }), /disabled=""/u);
  } finally {
    await server.close();
  }
});

test('allows phone edits below the name when phone support is enabled', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { AdminUserRow } = await server.ssrLoadModule('/src/pages/Admin.jsx');
    const user = { id: 1, full_name: 'Testperson', phone: '0701234567', is_admin: false, group_count: 0, passkey_count: 0 };
    const draft = { full_name: user.full_name, phone: user.phone, is_admin: false };
    const render = (overrides) => renderToStaticMarkup(React.createElement(AdminUserRow, { user, draft, phoneEnabled: true, phoneFormat: 'swedish', ...overrides }));
    const unchanged = render({});
    assert.match(unchanged, /aria-label="För och efternamn".*type="tel".*aria-label="Telefonnummer"/u);
    assert.match(unchanged, /<button[^>]*disabled=""[^>]*title="Spara ändringar"/u);
    assert.match(render({ draft: { ...draft, phone: '' } }), /<button(?![^>]*disabled)[^>]*title="Spara ändringar"/u);
    assert.doesNotMatch(render({ phoneEnabled: false }), /aria-label="Telefonnummer"/u);
  } finally {
    await server.close();
  }
});
