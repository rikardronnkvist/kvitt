import fs from 'node:fs';
import express from 'express';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

const databasePath = `./data/passkey-client-error-tests-${process.pid}.db`;
process.env.DB_PATH = databasePath;
process.env.JWT_SECRET = 'passkey-client-error-test-secret';

const { db, initializeDatabase } = await import('../../db/database.js');
const { default: passkeyRoutes } = await import('../passkey.routes.js');

let server;
let url;

beforeAll(async () => {
  initializeDatabase();
  const app = express();
  app.use(express.json());
  app.use('/passkey', passkeyRoutes);
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  url = `http://127.0.0.1:${server.address().port}/passkey/register/client-error`;
});

afterEach(() => vi.restoreAllMocks());

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  for (const suffix of ['', '-shm', '-wal']) fs.rmSync(`${databasePath}${suffix}`, { force: true });
});

const report = (body) => fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'User-Agent': `Test ${'x'.repeat(500)}` },
  body: JSON.stringify(body),
});

it('logs the error name and a bounded user agent, and nothing else from the client', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const response = await report({ name: 'NotAllowedError', registration_token: 'secret-token' });
  expect(response.status).toBe(204);
  expect(warn).toHaveBeenCalledOnce();
  const line = warn.mock.calls[0][0];
  expect(line).not.toContain('secret-token');
  const entry = JSON.parse(line);
  expect(entry).toMatchObject({ event: 'passkey.register.client_error', name: 'NotAllowedError' });
  expect(entry.host).toBe(new URL(url).host);
  expect(entry.user_agent).toHaveLength(300);
});

it('replaces unknown error names and rejects invalid bodies', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect((await report({ name: 'forged\nline' })).status).toBe(204);
  expect(JSON.parse(warn.mock.calls[0][0]).name).toBe('other');
  expect((await report([])).status).toBe(400);
  expect(warn).toHaveBeenCalledOnce();
});
