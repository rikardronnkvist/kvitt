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
