import fs from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';

const databasePath = `./data/setup-registration-tests-${process.pid}.db`;
process.env.DB_PATH = databasePath;
process.env.JWT_SECRET = 'setup-registration-test-secret';
process.env.FRONTEND_PUBLIC_ORIGIN = 'https://kvitt.example';

const { db, initializeDatabase } = await import('../../db/database.js');
const { getRegistrationAccessToken } = await import('../settings.js');
const { getSetupRegistrationUrl } = await import('../setup-registration.js');

beforeAll(() => initializeDatabase());

afterAll(() => {
  db.close();
  for (const suffix of ['', '-shm', '-wal']) fs.rmSync(`${databasePath}${suffix}`, { force: true });
});

it('returns the registration link only until an admin exists', () => {
  expect(getSetupRegistrationUrl()).toBe(`https://kvitt.example/register?${getRegistrationAccessToken()}`);
  db.prepare("INSERT INTO users (full_name, user_handle, is_admin) VALUES ('Admin', 'setup-admin', 1)").run();
  expect(getSetupRegistrationUrl()).toBeNull();
});
