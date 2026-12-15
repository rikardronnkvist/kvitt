import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('adding a passkey uses Devbox only when the server enables it', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  const originalWindow = globalThis.window;
  const originalStorage = globalThis.localStorage;
  const originalFetch = globalThis.fetch;
  try {
    const { addPasskeyToAccount } = await server.ssrLoadModule('/src/auth/passkey.js');
    const calls = [];
    globalThis.window = { location: { origin: 'http://localhost:5173' } };
    globalThis.localStorage = { getItem: () => 'session-token' };
    globalThis.fetch = async (url, options) => {
      calls.push({ url, method: options.method || 'GET' });
      if (url === '/api/auth/passkey/available') {
        return Response.json({ devbox_available: true });
      }
      assert.equal(url, '/api/auth/passkey/mine/devbox');
      assert.equal(options.headers.Authorization, 'Bearer session-token');
      return Response.json({ token: 'new-session', user: { id: 1 } }, { status: 201 });
    };
    assert.deepEqual(await addPasskeyToAccount(), { token: 'new-session', user: { id: 1 } });
    assert.deepEqual(calls, [
      { url: '/api/auth/passkey/available', method: 'GET' },
      { url: '/api/auth/passkey/mine/devbox', method: 'POST' },
    ]);

    calls.length = 0;
    globalThis.fetch = async (url, options) => {
      calls.push({ url, method: options.method || 'GET' });
      if (url === '/api/auth/passkey/available') return Response.json({ devbox_available: false });
      assert.equal(url, '/api/auth/passkey/mine/options');
      return Response.json({ error: 'Test failure' }, { status: 400 });
    };
    const production = await server.ssrLoadModule('/src/auth/passkey.js?production-test');
    await assert.rejects(production.addPasskeyToAccount(), /Test failure/u);
    assert.deepEqual(calls, [
      { url: '/api/auth/passkey/available', method: 'GET' },
      { url: '/api/auth/passkey/mine/options', method: 'POST' },
    ]);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    if (originalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = originalStorage;
    globalThis.fetch = originalFetch;
    await server.close();
  }
});
