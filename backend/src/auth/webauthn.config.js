function parseList(value) {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function parseOrigins() {
  return parseList(process.env.PASSKEY_ORIGIN || 'http://localhost:5173');
}

// Previous RP IDs whose passkeys can still be used to log in while users migrate to PASSKEY_RP_ID.
function parseLegacyRpIDs(rpID) {
  return [...new Set(parseList(process.env.PASSKEY_LEGACY_RP_IDS || ''))].filter((legacy) => legacy !== rpID);
}

export function getWebAuthnConfig() {
  const rpID = process.env.PASSKEY_RP_ID || 'localhost';
  const rpName = process.env.PASSKEY_RP_NAME || 'Kvitt';
  const origins = parseOrigins();
  const legacyRpIDs = parseLegacyRpIDs(rpID);

  return {
    rpID,
    legacyRpIDs,
    allowedRpIDs: [rpID, ...legacyRpIDs],
    rpName,
    origins,
    userVerification: 'preferred',
    residentKey: 'required',
    challengeTtlMs: 5 * 60 * 1000,
  };
}
