import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));
const storage = new Map();
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
let server;
let getDevboxUsers;
let loginWithDevbox;

before(async () => {
  globalThis.window = { location: { origin: 'http://localhost:5174', pathname: '/login' } };
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  server = await createServer({ root, configFile: false, logLevel: 'silent', server: { middlewareMode: true } });
  ({ getDevboxUsers, loginWithDevbox } = await server.ssrLoadModule('/src/lib/devbox.js'));
});

beforeEach(() => storage.clear());

after(async () => {
  await server?.close();
  if (originalWindow === undefined) delete globalThis.window;
  else Object.defineProperty(globalThis, 'window', originalWindow);
  if (originalStorage === undefined) delete globalThis.localStorage;
  else Object.defineProperty(globalThis, 'localStorage', originalStorage);
});

test('loads devbox users and hides the feature when the endpoint is unavailable', async (t) => {
  const users = [{ id: 7, name: 'Testperson', is_admin: true }];
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ users }));
  assert.deepEqual(await getDevboxUsers(), users);
  assert.equal(fetch.mock.calls[0].arguments[0], '/api/auth/devbox/users');

  fetch.mock.mockImplementation(async () => Response.json({ error: 'Hittades inte.' }, { status: 404 }));
  assert.equal(await getDevboxUsers(), null);
});

test('reports unexpected failures and invalid user lists', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Testfel' }, { status: 500 }));
  await assert.rejects(getDevboxUsers(), /Testfel/);
  fetch.mock.mockImplementation(async () => Response.json({ users: null }));
  await assert.rejects(getDevboxUsers(), /Kunde inte ladda testanvändare/);
});

test('logs in the selected user and only stores a valid returned token', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ token: 'test-token' }));
  await loginWithDevbox(7);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, '/api/auth/devbox/login');
  assert.equal(options.method, 'POST');
  assert.deepEqual(JSON.parse(options.body), { user_id: 7 });
  assert.equal(storage.get('tripp_token'), 'test-token');

  storage.clear();
  fetch.mock.mockImplementation(async () => Response.json({}));
  await assert.rejects(loginWithDevbox(7), /Kunde inte logga in testanvändare/);
  assert.equal(storage.has('tripp_token'), false);
});
