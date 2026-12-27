import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

test('preserves the status and message of a rejected registration', async () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  const previousWindow = globalThis.window;
  const previousStorage = globalThis.localStorage;
  const previousFetch = globalThis.fetch;
  globalThis.window = { location: { origin: 'http://localhost:5173' } };
  globalThis.localStorage = { getItem: () => null };
  globalThis.fetch = async () => Response.json({ error: 'Logga in i stället.' }, { status: 409 });
  try {
    const { post } = await server.ssrLoadModule('/src/api/client.js');
    await assert.rejects(post('/api/auth/passkey/register/options', {}), {
      status: 409,
      message: 'Logga in i stället.',
    });
  } finally {
    globalThis.window = previousWindow;
    globalThis.localStorage = previousStorage;
    globalThis.fetch = previousFetch;
    await server.close();
  }
});
