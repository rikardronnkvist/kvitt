import fs from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const databasePath = `./data/passkey-rp-tests-${process.pid}.db`;
process.env.DB_PATH = databasePath;
process.env.JWT_SECRET = 'passkey-rp-test-secret';
process.env.PASSKEY_RP_ID = 'teambail.se';
process.env.PASSKEY_ORIGIN = 'https://kvitt.teambail.se';
delete process.env.PASSKEY_LEGACY_RP_IDS;

const { db, initializeDatabase } = await import('../../db/database.js');
const { getWebAuthnConfig } = await import('../webauthn.config.js');
const {
  createAuthenticationOptions,
  createUserPasskeyOptions,
  getPasskeyAvailability,
  isPasskeyMigrationRequired,
  listUserPasskeys,
} = await import('../passkey.service.js');

const userId = 97001;

function insertPasskey(credentialId, rpId) {
  db.prepare(`
    INSERT INTO passkeys (user_id, credential_id, public_key, device_type, rp_id)
    VALUES (?, ?, 'key', 'singleDevice', ?)
  `).run(userId, credentialId, rpId);
}

beforeAll(() => {
  initializeDatabase();
});

beforeEach(() => {
  delete process.env.PASSKEY_LEGACY_RP_IDS;
  db.exec('DELETE FROM passkeys; DELETE FROM users;');
  db.prepare('INSERT INTO users (id, full_name, user_handle, is_placeholder) VALUES (?, ?, ?, 0)')
    .run(userId, 'Passkey User', 'passkey-user');
});

afterAll(() => {
  db.close();
  for (const suffix of ['', '-shm', '-wal']) {
    fs.rmSync(`${databasePath}${suffix}`, { force: true });
  }
});

describe('webauthn config', () => {
  it('parses legacy RP IDs and never lists the primary RP ID twice', () => {
    process.env.PASSKEY_LEGACY_RP_IDS = ' kvitt.teambail.se, teambail.se ,kvitt.teambail.se';

    const config = getWebAuthnConfig();

    expect(config.legacyRpIDs).toEqual(['kvitt.teambail.se']);
    expect(config.allowedRpIDs).toEqual(['teambail.se', 'kvitt.teambail.se']);
  });
});

describe('authentication options', () => {
  it('only accepts the primary and configured legacy RP IDs', async () => {
    process.env.PASSKEY_LEGACY_RP_IDS = 'kvitt.teambail.se';

    expect((await createAuthenticationOptions()).options.rpId).toBe('teambail.se');
    expect((await createAuthenticationOptions('kvitt.teambail.se')).options.rpId).toBe('kvitt.teambail.se');
    await expect(createAuthenticationOptions('evil.example')).rejects.toMatchObject({ status: 400 });
  });

  it('rejects a legacy RP ID once the legacy configuration is removed', async () => {
    await expect(createAuthenticationOptions('kvitt.teambail.se')).rejects.toMatchObject({ status: 400 });
  });
});

describe('passkey migration', () => {
  it('requires migration only while legacy is configured and no passkey exists on the primary RP ID', () => {
    insertPasskey('legacy-credential', 'kvitt.teambail.se');

    expect(isPasskeyMigrationRequired(userId)).toBe(false);

    process.env.PASSKEY_LEGACY_RP_IDS = 'kvitt.teambail.se';
    expect(isPasskeyMigrationRequired(userId)).toBe(true);

    insertPasskey('new-credential', 'teambail.se');
    expect(isPasskeyMigrationRequired(userId)).toBe(false);
  });

  it('treats passkeys with an unknown RP ID as legacy and flags them in the list', () => {
    process.env.PASSKEY_LEGACY_RP_IDS = 'kvitt.teambail.se';
    insertPasskey('unknown-credential', null);
    insertPasskey('new-credential', 'teambail.se');

    const flags = Object.fromEntries(listUserPasskeys(userId).map((passkey) => [passkey.credential_id, passkey.is_legacy]));

    expect(flags).toEqual({ 'unknown-credential': true, 'new-credential': false });
  });

  it('does not exclude legacy passkeys when creating a passkey on the new RP ID', async () => {
    process.env.PASSKEY_LEGACY_RP_IDS = 'kvitt.teambail.se';
    insertPasskey('legacy-credential', 'kvitt.teambail.se');
    insertPasskey('new-credential', 'teambail.se');

    const { options } = await createUserPasskeyOptions(userId);

    expect(options.excludeCredentials.map((credential) => credential.id)).toEqual(['new-credential']);
  });

  it('backfills the primary RP ID on startup only when no migration is configured', () => {
    insertPasskey('old-credential', null);
    initializeDatabase();
    expect(db.prepare('SELECT rp_id FROM passkeys').get().rp_id).toBe('teambail.se');

    db.exec('UPDATE passkeys SET rp_id = NULL');
    process.env.PASSKEY_LEGACY_RP_IDS = 'kvitt.teambail.se';
    initializeDatabase();
    expect(db.prepare('SELECT rp_id FROM passkeys').get().rp_id).toBeNull();
  });

  it('advertises legacy RP IDs to the login page', () => {
    process.env.PASSKEY_LEGACY_RP_IDS = 'kvitt.teambail.se';

    expect(getPasskeyAvailability()).toMatchObject({ rpID: 'teambail.se', legacyRpIDs: ['kvitt.teambail.se'] });
  });
});
