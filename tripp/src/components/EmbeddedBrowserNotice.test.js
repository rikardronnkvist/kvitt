import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('shows browser guidance for embedded browsers or after a passkey failure', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  try {
    const { default: EmbeddedBrowserNotice } = await server.ssrLoadModule('/src/components/EmbeddedBrowserNotice.jsx');
    globalThis.window = { matchMedia: () => ({ matches: false }) };
    const render = (forceShow = false) => renderToStaticMarkup(React.createElement(EmbeddedBrowserNotice, { forceShow }));
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Mozilla/5.0 [FBAN/MessengerForiOS;FBAV/480.0]' } });
    assert.match(render(), /inbyggd webbläsare.*Kopiera länken/u);
    assert.match(render(), /Kopiera länk/u);
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Mozilla/5.0 Safari/604.1' } });
    assert.equal(render(), '');
    assert.match(render(true), /Om du öppnade länken.*reseinbjudan/u);
  } finally {
    if (originalNavigator === undefined) delete globalThis.navigator;
    else Object.defineProperty(globalThis, 'navigator', originalNavigator);
    if (originalWindow === undefined) delete globalThis.window;
    else Object.defineProperty(globalThis, 'window', originalWindow);
    await server.close();
  }
});
