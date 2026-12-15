import fs from 'node:fs';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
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
  verifyAuthentication,
  verifyRegistration,
  verifyUserPasskeyRegistration,
} = await import('../passkey.service.js');
const { challengeStore } = await import('../challenge-store.js');

const userId = 97001;

function insertPasskey(credentialId, rpId) {
  db.prepare(`
    INSERT INTO passkeys (user_id, credential_id, public_key, device_type, rp_id)
    VALUES (?, ?, 'key', 'singleDevice', ?)
  `).run(userId, credentialId, rpId);
}

const hash = (value) => createHash('sha256').update(value).digest();

function createSigningPasskey(rpId) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const cose = Buffer.concat([
    Buffer.from('a5010203262001215820', 'hex'), Buffer.from(jwk.x, 'base64url'),
    Buffer.from('225820', 'hex'), Buffer.from(jwk.y, 'base64url'),
  ]);
  const id = randomBytes(32).toString('base64url');
  db.prepare(`
    INSERT INTO passkeys (user_id, credential_id, public_key, device_type, rp_id)
    VALUES (?, ?, ?, 'singleDevice', ?)
  `).run(userId, id, cose.toString('base64url'), rpId);

  return {
    id,
    async assertion(origin = 'https://kvitt.teambail.se') {
      const { requestId, options } = await createAuthenticationOptions(rpId);
      const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: options.challenge, origin }));
      const authenticatorData = Buffer.concat([hash(rpId), Buffer.from([0x05, 0, 0, 0, 0])]);
      return {
        requestId,
        response: {
          id, rawId: id, type: 'public-key',
          response: {
            clientDataJSON: clientData.toString('base64url'),
            authenticatorData: authenticatorData.toString('base64url'),
            signature: sign('sha256', Buffer.concat([authenticatorData, hash(clientData)]), privateKey).toString('base64url'),
          },
        },
      };
    },
  };
}

beforeAll(() => {
  initializeDatabase();
});

beforeEach(() => {
  delete process.env.PASSKEY_LEGACY_RP_IDS;
  process.env.PASSKEY_ORIGIN = 'https://kvitt.teambail.se';
  db.exec('DELETE FROM activity_logs; DELETE FROM passkeys; DELETE FROM users;');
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

describe('WebAuthn origin verification', () => {
  it('verifies a signed Tripp assertion and rejects an unlisted origin', async () => {
    process.env.PASSKEY_ORIGIN = 'https://kvitt.teambail.se,https://tripp.teambail.se';
    const passkey = createSigningPasskey('teambail.se');
    expect(await verifyAuthentication(await passkey.assertion('https://tripp.teambail.se'))).toHaveProperty('token');
    await expect(verifyAuthentication(await passkey.assertion('https://evil.teambail.se'))).rejects.toMatchObject({ status: 401 });
  });

  it.each(['register', 'register-existing'])('checks both origins in %s verification', async (purpose) => {
    process.env.PASSKEY_ORIGIN = 'https://kvitt.teambail.se,https://tripp.teambail.se';
    async function verify(origin) {
      const requestId = randomBytes(16).toString('hex');
      const challenge = randomBytes(32).toString('base64url');
      challengeStore.set({ requestId, purpose, challenge, userId, expiresAt: Date.now() + 10000 });
      const response = {
        id: 'YQ', rawId: 'YQ', type: 'public-key',
        response: {
          clientDataJSON: Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge, origin })).toString('base64url'),
          attestationObject: '',
        },
      };
      return purpose === 'register'
        ? verifyRegistration({ requestId, response })
        : verifyUserPasskeyRegistration({ requestId, response, userId });
    }
    await expect(verify('https://evil.teambail.se')).rejects.toThrow(/origin/i);
    await expect(verify('https://tripp.teambail.se')).rejects.not.toThrow(/origin/i);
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
  it('removes the authenticated user\'s old and unknown RP IDs after a verified current-RP login', async () => {
    process.env.PASSKEY_LEGACY_RP_IDS = 'kvitt.teambail.se';
    const legacy = createSigningPasskey('kvitt.teambail.se');
    const current = createSigningPasskey('teambail.se');
    insertPasskey('other-current', 'teambail.se');
    insertPasskey('other-old', 'former.teambail.se');
    insertPasskey('unknown', null);
    insertPasskey('empty', '');
    db.prepare('INSERT INTO users (id, full_name, user_handle, is_placeholder) VALUES (?, ?, ?, 0)')
      .run(userId + 1, 'Other User', 'other-user');
    db.prepare("INSERT INTO passkeys (user_id, credential_id, public_key, device_type, rp_id) VALUES (?, 'other-user-old', 'key', 'singleDevice', 'kvitt.teambail.se')")
      .run(userId + 1);
    db.prepare("INSERT INTO passkeys (user_id, credential_id, public_key, device_type, rp_id) VALUES (?, 'other-user-unknown', 'key', 'singleDevice', NULL)")
      .run(userId + 1);

    await verifyAuthentication(await legacy.assertion());
    await expect(verifyAuthentication(await current.assertion('https://evil.teambail.se'))).rejects.toMatchObject({ status: 401 });
    expect(listUserPasskeys(userId)).toHaveLength(6);

    expect(await verifyAuthentication(await current.assertion())).toHaveProperty('token');
    expect(listUserPasskeys(userId).map((passkey) => passkey.credential_id).sort())
      .toEqual([current.id, 'other-current'].sort());
    expect(db.prepare('SELECT COUNT(*) AS count FROM passkeys WHERE user_id = ?').get(userId + 1).count).toBe(2);
    const deletions = db.prepare("SELECT entity_id, metadata_json FROM activity_logs WHERE event_type = 'auth.passkey.deleted' ORDER BY entity_id").all();
    expect(deletions).toHaveLength(4);
    expect(deletions.every((entry) => JSON.parse(entry.metadata_json).reason === 'rp_id_migration')).toBe(true);
  });

  it('cleans up known old RP IDs even after the legacy configuration has been removed', async () => {
    const current = createSigningPasskey('teambail.se');
    db.prepare('UPDATE passkeys SET rp_id = NULL WHERE credential_id = ?').run(current.id);
    insertPasskey('old-credential', 'kvitt.teambail.se');
    await verifyAuthentication(await current.assertion());
    expect(listUserPasskeys(userId)).toMatchObject([{ credential_id: current.id, rp_id: 'teambail.se' }]);
  });

  it('rolls back cleanup if recording the deletion fails', async () => {
    const current = createSigningPasskey('teambail.se');
    insertPasskey('old-credential', 'kvitt.teambail.se');
    insertPasskey('unknown-credential', null);
    db.exec(`
      CREATE TRIGGER reject_passkey_deletion_log BEFORE INSERT ON activity_logs
      WHEN NEW.event_type = 'auth.passkey.deleted'
      BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END;
    `);
    try {
      await expect(verifyAuthentication(await current.assertion())).rejects.toThrow('audit unavailable');
      expect(listUserPasskeys(userId).map((passkey) => passkey.credential_id).sort()).toEqual([current.id, 'old-credential', 'unknown-credential'].sort());
    } finally {
      db.exec('DROP TRIGGER reject_passkey_deletion_log');
    }
  });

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
