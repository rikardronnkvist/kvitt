import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('explains how to save the passkey in Passwords and shows the error code', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { default: PasskeyRegistrationHelp } = await server.ssrLoadModule('/src/components/PasskeyRegistrationHelp.jsx');
    const markup = renderToStaticMarkup(React.createElement(PasskeyRegistrationHelp, { errorName: 'NotAllowedError' }));
    assert.match(markup, /Fick du upp Microsoft Authenticator\?/u);
    assert.match(markup, /Autofyll och lösenord/u);
    assert.match(markup, /NotAllowedError/u);
    assert.doesNotMatch(markup, /auth\.registrationHelp/u);
  } finally {
    await server.close();
  }
});

test('reports only the error name and maps registration errors', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  const originalFetch = globalThis.fetch;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    const { getPasskeyErrorMessage, reportRegistrationError } = await server.ssrLoadModule('/src/auth/passkey.js');
    const named = (name) => Object.assign(new Error('private detail'), { name });
    assert.match(getPasskeyErrorMessage(named('NotAllowedError'), 'register'), /Passkey-registreringen avbröts/u);
    assert.match(getPasskeyErrorMessage(named('InvalidStateError'), 'register'), /redan en passkey/u);

    Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { origin: 'https://tripp.example' } } });
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } });
    let sent;
    globalThis.fetch = async (url, options) => {
      sent = { url: String(url), body: JSON.parse(options.body) };
      throw new Error('offline');
    };
    await reportRegistrationError(named('NotAllowedError'));
    assert.match(sent.url, /\/api\/auth\/passkey\/register\/client-error$/u);
    assert.deepEqual(sent.body, { name: 'NotAllowedError' });
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow); else delete globalThis.window;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage); else delete globalThis.localStorage;
    await server.close();
  }
});
