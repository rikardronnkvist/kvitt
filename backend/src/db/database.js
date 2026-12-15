import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ensureRegistrationAccessToken } from '../utils/settings.js';
import { createUniqueSlug, isReservedTripSlug, slugifyGroupName } from '../utils/slug.js';
import { DEFAULT_MILEAGE_RATE } from '../utils/mileage.js';
import { defaultCategoryDescriptions } from '../i18n/sv-se.js';
import { getWebAuthnConfig } from '../auth/webauthn.config.js';
import { backfillMissingAvatarIcons } from '../utils/avatar-icons.js';

function resolveDbPath() {
  const preferredPath = process.env.DB_PATH || '/app/data/kvitt.db';

  try {
    fs.mkdirSync(path.dirname(preferredPath), { recursive: true });
    fs.accessSync(path.dirname(preferredPath), fs.constants.W_OK);
    return preferredPath;
  } catch {
    const fallbackPath = path.resolve(process.cwd(), 'data', 'kvitt.db');
    fs.mkdirSync(path.dirname(fallbackPath), { recursive: true });
    return fallbackPath;
  }
}

const dbPath = resolveDbPath();

export const db = new Database(dbPath);
db.pragma('foreign_keys = ON');
db.pragma('journal_mode = WAL');

function tableHasColumn(columns, columnName) {
  return columns.some((column) => column.name === columnName);
}

function getUserSelectExpressions(hasColumn) {
  return {
    selectEmail: hasColumn('email') ? 'NULLIF(email, \'\')' : 'NULL',
    selectPasswordHash: hasColumn('password_hash') ? 'NULLIF(password_hash, \'\')' : 'NULL',
    selectCreatedAt: hasColumn('created_at') ? 'COALESCE(created_at, CURRENT_TIMESTAMP)' : 'CURRENT_TIMESTAMP',
    selectIsAdmin: hasColumn('is_admin') ? 'COALESCE(is_admin, 0)' : '0',
    selectFullName: hasColumn('full_name') ? 'full_name' : 'NULL',
    selectPhone: hasColumn('phone') ? 'NULLIF(phone, \'\')' : 'NULL',
    selectInitials: hasColumn('initials') ? 'initials' : 'NULL',
    selectAvatarPath: hasColumn('avatar_path') ? 'avatar_path' : 'NULL',
    selectAvatarVersion: hasColumn('avatar_version') ? 'COALESCE(avatar_version, 0)' : '0',
    selectThemePreference: hasColumn('theme_preference') ? "COALESCE(NULLIF(theme_preference, ''), 'system')" : "'system'",
    selectUserHandle: hasColumn('user_handle')
      ? 'COALESCE(NULLIF(user_handle, \'\'), \'legacy-\' || id)'
      : '\'legacy-\' || id',
  };
}

function migrateUsersTableForPasskeys(expressions) {
  const {
    selectEmail,
    selectPasswordHash,
    selectCreatedAt,
    selectIsAdmin,
    selectFullName,
    selectPhone,
    selectInitials,
    selectAvatarPath,
    selectAvatarVersion,
    selectThemePreference,
    selectUserHandle,
  } = expressions;

  db.exec('PRAGMA foreign_keys = OFF');
  const migrateUsersTable = db.transaction(() => {
    db.exec(`
      CREATE TABLE users_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT UNIQUE,
        password_hash TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        is_admin INTEGER NOT NULL DEFAULT 0,
        full_name TEXT,
        phone TEXT,
        initials TEXT,
        avatar_path TEXT,
        avatar_version INTEGER NOT NULL DEFAULT 0,
        theme_preference TEXT NOT NULL DEFAULT 'system',
        user_handle TEXT UNIQUE NOT NULL
      );
    `);

    db.exec(`
      INSERT INTO users_new (id, email, password_hash, created_at, is_admin, full_name, phone, initials, avatar_path, avatar_version, theme_preference, user_handle)
      SELECT
        id,
        ${selectEmail},
        ${selectPasswordHash},
        ${selectCreatedAt},
        ${selectIsAdmin},
        ${selectFullName},
        ${selectPhone},
        ${selectInitials},
        ${selectAvatarPath},
        ${selectAvatarVersion},
        ${selectThemePreference},
        ${selectUserHandle}
      FROM users;
    `);

    db.exec('DROP TABLE users');
    db.exec('ALTER TABLE users_new RENAME TO users');
  });

  try {
    migrateUsersTable();
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

function ensureUniqueUserHandles() {
  const duplicateUserHandles = db.prepare(`
    SELECT user_handle
    FROM users
    GROUP BY user_handle
    HAVING COUNT(*) > 1
  `).all();

  if (duplicateUserHandles.length === 0) {
    return;
  }

  const updateHandle = db.prepare('UPDATE users SET user_handle = ? WHERE id = ?');
  const rows = db.prepare('SELECT id, user_handle FROM users ORDER BY id ASC').all();
  for (const row of rows) {
    const conflict = db.prepare('SELECT id FROM users WHERE user_handle = ? AND id != ?').get(row.user_handle, row.id);
    if (conflict) {
      updateHandle.run(`legacy-${row.id}-${randomUUID()}`, row.id);
    }
  }
}

function ensureUsersSchemaForPasskeys() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      is_admin INTEGER NOT NULL DEFAULT 0,
      password_hash TEXT NOT NULL,
      full_name TEXT,
      phone TEXT,
      avatar_path TEXT,
      avatar_version INTEGER NOT NULL DEFAULT 0,
      theme_preference TEXT NOT NULL DEFAULT 'system',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const userColumns = db.prepare('PRAGMA table_info(users)').all();
  const getColumn = (name) => userColumns.find((column) => column.name === name);
  const hasColumn = (name) => Boolean(getColumn(name));

  const hasTargetColumns = ['email', 'password_hash', 'created_at', 'is_admin', 'full_name', 'phone', 'initials', 'avatar_path', 'avatar_version', 'user_handle']
    .every((name) => hasColumn(name));
  const hasNullableEmail = hasColumn('email') && getColumn('email').notnull === 0;
  const hasNullablePassword = hasColumn('password_hash') && getColumn('password_hash').notnull === 0;
  const hasUserHandleConstraint = hasColumn('user_handle') && getColumn('user_handle').notnull === 1;

  if (hasTargetColumns && hasNullableEmail && hasNullablePassword && hasUserHandleConstraint) {
    return;
  }

  const expressions = getUserSelectExpressions(hasColumn);
  migrateUsersTableForPasskeys(expressions);
  ensureUniqueUserHandles();
}

function createCoreSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT UNIQUE,
      theme_color TEXT,
      mileage_rate REAL NOT NULL DEFAULT ${DEFAULT_MILEAGE_RATE},
      created_by INTEGER NOT NULL REFERENCES users(id),
      archived_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS group_members (
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (group_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS expense_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      icon TEXT NOT NULL,
      description TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      amount REAL NOT NULL,
      distance_mil INTEGER,
      currency TEXT NOT NULL DEFAULT 'SEK',
      category_id INTEGER REFERENCES expense_categories(id),
      paid_by_user_id INTEGER NOT NULL REFERENCES users(id),
      notes TEXT,
      occurred_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS expense_splits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      expense_id INTEGER NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      amount_owed REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settlements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      payer_id INTEGER NOT NULL REFERENCES users(id),
      receiver_id INTEGER NOT NULL REFERENCES users(id),
      amount REAL NOT NULL,
      settled_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS passkeys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      credential_id TEXT NOT NULL UNIQUE,
      name TEXT,
      public_key TEXT NOT NULL,
      counter INTEGER NOT NULL DEFAULT 0,
      device_type TEXT NOT NULL,
      backed_up INTEGER NOT NULL DEFAULT 0,
      transports TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      last_used_at DATETIME
    );

    CREATE TABLE IF NOT EXISTS api_tokens (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      secret_hash TEXT NOT NULL,
      scopes TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      last_used_at DATETIME,
      expires_at DATETIME,
      revoked_at DATETIME
    );

    CREATE TABLE IF NOT EXISTS oauth_clients (
      client_id TEXT PRIMARY KEY,
      client_secret_hash TEXT,
      client_name TEXT,
      client_uri TEXT,
      logo_uri TEXT,
      redirect_uris TEXT NOT NULL,
      token_endpoint_auth_method TEXT NOT NULL DEFAULT 'none',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      last_used_at DATETIME
    );

    CREATE TABLE IF NOT EXISTS oauth_grants (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id TEXT NOT NULL,
      client_name TEXT,
      scopes TEXT NOT NULL,
      resource TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      last_used_at DATETIME,
      revoked_at DATETIME
    );

    CREATE TABLE IF NOT EXISTS oauth_authorization_codes (
      code_hash TEXT PRIMARY KEY,
      grant_id TEXT NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
      client_id TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      scopes TEXT NOT NULL,
      resource TEXT NOT NULL,
      expires_at DATETIME NOT NULL,
      used_at DATETIME
    );

    CREATE TABLE IF NOT EXISTS oauth_tokens (
      id TEXT PRIMARY KEY,
      grant_id TEXT NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
      token_type TEXT NOT NULL CHECK (token_type IN ('access','refresh')),
      secret_hash TEXT NOT NULL,
      scopes TEXT NOT NULL,
      resource TEXT NOT NULL,
      family_id TEXT NOT NULL,
      expires_at DATETIME NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      used_at DATETIME,
      revoked_at DATETIME
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS group_invites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      expires_at DATETIME NOT NULL
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      app TEXT NOT NULL DEFAULT 'kvitt',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT NOT NULL,
      action TEXT NOT NULL,
      actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      target_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE,
      entity_type TEXT NOT NULL,
      entity_id INTEGER,
      metadata_json TEXT,
      ip_address TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id ON push_subscriptions(user_id);
    CREATE INDEX IF NOT EXISTS idx_group_invites_token ON group_invites(token);
    CREATE INDEX IF NOT EXISTS idx_group_invites_group_id ON group_invites(group_id);
    CREATE INDEX IF NOT EXISTS idx_group_members_user_id ON group_members(user_id);
    CREATE INDEX IF NOT EXISTS idx_expenses_group_id ON expenses(group_id);
    CREATE INDEX IF NOT EXISTS idx_expense_splits_expense_id ON expense_splits(expense_id);
    CREATE INDEX IF NOT EXISTS idx_settlements_group_id ON settlements(group_id);
    CREATE INDEX IF NOT EXISTS idx_passkeys_user_id ON passkeys(user_id);
    CREATE INDEX IF NOT EXISTS idx_passkeys_credential_id ON passkeys(credential_id);
    CREATE INDEX IF NOT EXISTS idx_api_tokens_user_id ON api_tokens(user_id);
    CREATE INDEX IF NOT EXISTS idx_api_tokens_active ON api_tokens(id, revoked_at, expires_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_oauth_grants_identity ON oauth_grants(user_id, client_id, resource);
    CREATE INDEX IF NOT EXISTS idx_oauth_grants_user_id ON oauth_grants(user_id);
    CREATE INDEX IF NOT EXISTS idx_oauth_tokens_grant_id ON oauth_tokens(grant_id);
    CREATE INDEX IF NOT EXISTS idx_oauth_tokens_family_id ON oauth_tokens(family_id);
    CREATE INDEX IF NOT EXISTS idx_activity_logs_created_at ON activity_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_activity_logs_actor_user_id ON activity_logs(actor_user_id);
    CREATE INDEX IF NOT EXISTS idx_activity_logs_group_id ON activity_logs(group_id);
    CREATE INDEX IF NOT EXISTS idx_activity_logs_event_type ON activity_logs(event_type);

    CREATE TABLE IF NOT EXISTS user_recovery_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token TEXT UNIQUE NOT NULL,
      expires_at DATETIME NOT NULL,
      used_at DATETIME
    );

    CREATE INDEX IF NOT EXISTS idx_user_recovery_tokens_token ON user_recovery_tokens(token);
  `);
}

function ensureUsersTableColumns() {
  const userColumns = db.prepare('PRAGMA table_info(users)').all();
  if (!tableHasColumn(userColumns, 'is_admin')) {
    db.exec('ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0');
  }
  if (!tableHasColumn(userColumns, 'full_name')) {
    db.exec('ALTER TABLE users ADD COLUMN full_name TEXT');
  }
  if (!tableHasColumn(userColumns, 'phone')) {
    db.exec('ALTER TABLE users ADD COLUMN phone TEXT');
  }
  if (!tableHasColumn(userColumns, 'initials')) {
    db.exec('ALTER TABLE users ADD COLUMN initials TEXT');
  }
  if (!tableHasColumn(userColumns, 'avatar_path')) {
    db.exec('ALTER TABLE users ADD COLUMN avatar_path TEXT');
  }
  if (!tableHasColumn(userColumns, 'avatar_version')) {
    db.exec('ALTER TABLE users ADD COLUMN avatar_version INTEGER NOT NULL DEFAULT 0');
  }
  db.exec('UPDATE users SET avatar_version = 0 WHERE avatar_version IS NULL OR avatar_version < 0');
  if (!tableHasColumn(userColumns, 'avatar_icon')) {
    db.exec('ALTER TABLE users ADD COLUMN avatar_icon TEXT');
  }
  if (!tableHasColumn(userColumns, 'theme_preference')) {
    db.exec("ALTER TABLE users ADD COLUMN theme_preference TEXT NOT NULL DEFAULT 'system'");
  }
  db.exec("UPDATE users SET theme_preference = 'system' WHERE theme_preference IS NULL OR theme_preference NOT IN ('system', 'light', 'dark')");
  if (!tableHasColumn(userColumns, 'user_handle')) {
    db.exec('ALTER TABLE users ADD COLUMN user_handle TEXT');
  }
  db.exec('UPDATE users SET user_handle = COALESCE(NULLIF(user_handle, \'\'), \'legacy-\' || id)');

  if (!tableHasColumn(userColumns, 'is_placeholder')) {
    db.exec('ALTER TABLE users ADD COLUMN is_placeholder INTEGER NOT NULL DEFAULT 0');
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_user_handle ON users(user_handle)');

  const adminCount = db.prepare('SELECT COUNT(*) AS count FROM users WHERE is_admin = 1').get();
  if (Number(adminCount.count) === 0) {
    const firstUser = db.prepare('SELECT id FROM users ORDER BY created_at ASC, id ASC LIMIT 1').get();
    if (firstUser) {
      db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(firstUser.id);
    }
  }
}

function ensureGroupColumnsAndSlugs() {
  const groupColumns = db.prepare('PRAGMA table_info(groups)').all();
  if (!tableHasColumn(groupColumns, 'theme_color')) {
    db.exec('ALTER TABLE groups ADD COLUMN theme_color TEXT');
  }
  if (!tableHasColumn(groupColumns, 'slug')) {
    db.exec('ALTER TABLE groups ADD COLUMN slug TEXT');
  }
  if (!tableHasColumn(groupColumns, 'mileage_rate')) {
    db.exec(`ALTER TABLE groups ADD COLUMN mileage_rate REAL NOT NULL DEFAULT ${DEFAULT_MILEAGE_RATE}`);
  }
  if (!tableHasColumn(groupColumns, 'archived_at')) {
    db.exec('ALTER TABLE groups ADD COLUMN archived_at DATETIME');
  }

  const usedSlugs = new Set(
    db.prepare("SELECT slug FROM groups WHERE slug IS NOT NULL AND TRIM(slug) != ''")
      .all()
      .map((row) => row.slug)
  );
  const groupsMissingSlug = db.prepare("SELECT id, name FROM groups WHERE slug IS NULL OR TRIM(slug) = '' ORDER BY id ASC").all();
  const updateGroupSlug = db.prepare('UPDATE groups SET slug = ? WHERE id = ?');

  for (const group of groupsMissingSlug) {
    const baseSlug = slugifyGroupName(group.name);
    const uniqueSlug = createUniqueSlug(baseSlug, (candidate) => usedSlugs.has(candidate));
    updateGroupSlug.run(uniqueSlug, group.id);
    usedSlugs.add(uniqueSlug);
  }

  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_groups_slug ON groups(slug)');
  db.prepare('UPDATE groups SET mileage_rate = ? WHERE mileage_rate IS NULL OR mileage_rate <= 0').run(DEFAULT_MILEAGE_RATE);
}

function normalizeSplitAmounts(splits) {
  for (const split of splits) {
    split.amount_owed = Math.max(1, split.amount_owed);
  }
}

function ensureMinimumExpenseAmount(expense, splits, updateExpense) {
  let targetAmount = expense.amount;
  const minimumSplitTotal = splits.length;

  if (targetAmount < minimumSplitTotal) {
    targetAmount = minimumSplitTotal;
    updateExpense.run(targetAmount, expense.id);
  }

  return targetAmount;
}

function rebalanceSplitAmounts(splits, targetAmount) {
  let diff = targetAmount - splits.reduce((sum, split) => sum + split.amount_owed, 0);
  if (diff === 0) {
    return;
  }

  while (diff !== 0) {
    let changed = false;
    for (const split of splits) {
      if (diff > 0) {
        split.amount_owed += 1;
        diff -= 1;
        changed = true;
      } else if (split.amount_owed > 1) {
        split.amount_owed -= 1;
        diff += 1;
        changed = true;
      }

      if (diff === 0) {
        break;
      }
    }

    if (!changed) {
      splits[0].amount_owed += diff;
      diff = 0;
    }
  }
}

function persistSplitAmounts(splits, updateSplit) {
  for (const split of splits) {
    updateSplit.run(split.amount_owed, split.id);
  }
}

function reconcileExpenseSplits() {
  const reconcileSplits = db.transaction(() => {
    const expenses = db.prepare('SELECT id, CAST(ROUND(amount) AS INTEGER) AS amount FROM expenses').all();
    const listSplits = db.prepare('SELECT id, CAST(ROUND(amount_owed) AS INTEGER) AS amount_owed FROM expense_splits WHERE expense_id = ? ORDER BY id ASC');
    const updateSplit = db.prepare('UPDATE expense_splits SET amount_owed = ? WHERE id = ?');
    const updateExpense = db.prepare('UPDATE expenses SET amount = ? WHERE id = ?');

    for (const expense of expenses) {
      const splits = listSplits.all(expense.id);
      if (!splits.length) {
        continue;
      }

      normalizeSplitAmounts(splits);
      const targetAmount = ensureMinimumExpenseAmount(expense, splits, updateExpense);
      rebalanceSplitAmounts(splits, targetAmount);
      persistSplitAmounts(splits, updateSplit);
    }
  });

  reconcileSplits();
}

function ensureExpenseColumnsAndData() {
  let expenseColumns = db.prepare('PRAGMA table_info(expenses)').all();
  if (!tableHasColumn(expenseColumns, 'distance_mil')) {
    db.exec('ALTER TABLE expenses ADD COLUMN distance_mil INTEGER');
    expenseColumns = db.prepare('PRAGMA table_info(expenses)').all();
  }
  if (!tableHasColumn(expenseColumns, 'category_id')) {
    db.exec('ALTER TABLE expenses ADD COLUMN category_id INTEGER REFERENCES expense_categories(id)');
    expenseColumns = db.prepare('PRAGMA table_info(expenses)').all();
  }
  if (!tableHasColumn(expenseColumns, 'occurred_at')) {
    db.exec('ALTER TABLE expenses ADD COLUMN occurred_at DATETIME');
  }
  db.exec("UPDATE expenses SET occurred_at = COALESCE(created_at, datetime('now')) WHERE occurred_at IS NULL");
  db.exec('UPDATE expenses SET amount = ROUND(amount)');
  db.exec('UPDATE expense_splits SET amount_owed = ROUND(amount_owed)');
  db.exec('UPDATE settlements SET amount = ROUND(amount)');
  reconcileExpenseSplits();
}

function ensurePasskeyColumnsAndSeedCategories() {
  const passkeyColumns = db.prepare('PRAGMA table_info(passkeys)').all();
  if (!tableHasColumn(passkeyColumns, 'name')) {
    db.exec('ALTER TABLE passkeys ADD COLUMN name TEXT');
  }
  if (!tableHasColumn(passkeyColumns, 'rp_id')) {
    db.exec('ALTER TABLE passkeys ADD COLUMN rp_id TEXT');
  }
  // Without a configured migration all existing passkeys belong to the current RP ID. During a migration
  // they stay NULL (unknown) and are resolved from the authenticator data on the next login.
  const { rpID, legacyRpIDs } = getWebAuthnConfig();
  if (legacyRpIDs.length === 0) {
    db.prepare('UPDATE passkeys SET rp_id = ? WHERE rp_id IS NULL').run(rpID);
  }

  const categories = [
    { name: 'Övrigt', icon: 'shapes', sort_order: 0 },
    { name: 'Bil', icon: 'car', sort_order: 1 },
    { name: 'Resa', icon: 'plane', sort_order: 2 },
    { name: 'Mat', icon: 'utensils-crossed', sort_order: 3 },
    { name: 'Dryck', icon: 'wine', sort_order: 4 },
    { name: 'Boende', icon: 'house', sort_order: 5 },
  ];

  // Migrate legacy category name when upgrading existing databases.
  const legacyCarTripCategory = db.prepare('SELECT id FROM expense_categories WHERE name = ?').get('Bilresa');
  if (legacyCarTripCategory) {
    const renamedCategory = db.prepare('SELECT id FROM expense_categories WHERE name = ?').get('Bil');
    if (!renamedCategory) {
      db.prepare('UPDATE expense_categories SET name = ? WHERE id = ?').run('Bil', legacyCarTripCategory.id);
    }
  }

  const insertCategory = db.prepare(`
    INSERT OR IGNORE INTO expense_categories (name, icon, sort_order)
    VALUES (?, ?, ?)
  `);
  for (const category of categories) {
    insertCategory.run(category.name, category.icon, category.sort_order);
  }

  const updateCategorySortOrder = db.prepare('UPDATE expense_categories SET sort_order = ? WHERE name = ?');
  for (const category of categories) {
    updateCategorySortOrder.run(category.sort_order, category.name);
  }

  const categoryColumns = db.prepare('PRAGMA table_info(expense_categories)').all();
  if (!tableHasColumn(categoryColumns, 'description')) {
    db.exec('ALTER TABLE expense_categories ADD COLUMN description TEXT');
  }

  // Only fill in descriptions that were never set, so admin edits (including clearing one) are kept.
  const seedCategoryDescription = db.prepare(`
    UPDATE expense_categories
    SET description = ?
    WHERE name = ? AND description IS NULL
  `);
  for (const [name, description] of Object.entries(defaultCategoryDescriptions)) {
    seedCategoryDescription.run(description, name);
  }

  const categoryRows = db.prepare('SELECT id FROM expense_categories ORDER BY sort_order ASC, id ASC').all();
  const uncategorizedExpenses = db.prepare('SELECT id FROM expenses WHERE category_id IS NULL').all();
  if (categoryRows.length && uncategorizedExpenses.length) {
    const updateCategory = db.prepare('UPDATE expenses SET category_id = ? WHERE id = ?');
    const tx = db.transaction(() => {
      for (const expense of uncategorizedExpenses) {
        const randomCategory = categoryRows[Math.floor(Math.random() * categoryRows.length)];
        updateCategory.run(randomCategory.id, expense.id);
      }
    });
    tx();
  }
}

function createTripSchema() {
  // Tripp tables are always created so the module can be enabled later without a migration step.
  db.exec(`
    CREATE TABLE IF NOT EXISTS trips (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT,
      area TEXT,
      description TEXT,
      notes TEXT,
      theme_color TEXT,
      status TEXT NOT NULL DEFAULT 'proposal' CHECK (status IN ('proposal', 'confirmed')),
      group_id INTEGER UNIQUE REFERENCES groups(id) ON DELETE SET NULL,
      start_date TEXT,
      end_date TEXT,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      confirmed_at DATETIME,
      archived_at DATETIME
    );

    CREATE TABLE IF NOT EXISTS trip_participants (
      trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
      interest TEXT CHECK (interest IN ('yes', 'maybe', 'no')),
      joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (trip_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS trip_date_options (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      note TEXT,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS trip_date_votes (
      option_id INTEGER NOT NULL REFERENCES trip_date_options(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      answer TEXT NOT NULL CHECK (answer IN ('yes', 'maybe', 'no')),
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (option_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS trip_invites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      expires_at DATETIME NOT NULL
    );

    CREATE TABLE IF NOT EXISTS trip_places (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
      lat REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
      lng REAL NOT NULL CHECK (lng BETWEEN -180 AND 180),
      show_weather INTEGER NOT NULL DEFAULT 0 CHECK (show_weather IN (0, 1)),
      is_main INTEGER NOT NULL DEFAULT 0 CHECK (is_main IN (0, 1)),
      url TEXT,
      notes TEXT CHECK (notes IS NULL OR length(notes) BETWEEN 0 AND 500),
      sort INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS trip_lists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 64),
      activity_order INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS trip_list_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      list_id INTEGER NOT NULL REFERENCES trip_lists(id) ON DELETE CASCADE,
      text TEXT NOT NULL CHECK (length(trim(text)) BETWEEN 1 AND 64),
      checked INTEGER NOT NULL DEFAULT 0 CHECK (checked IN (0, 1)),
      checked_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      sort INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS weather_cache (
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      payload TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      last_modified TEXT,
      PRIMARY KEY (lat, lng)
    );

    CREATE TABLE IF NOT EXISTS weather_history_cache (
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      payload TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      PRIMARY KEY (lat, lng)
    );

    CREATE INDEX IF NOT EXISTS idx_trip_participants_user_id ON trip_participants(user_id);
    CREATE INDEX IF NOT EXISTS idx_trip_date_options_trip_id ON trip_date_options(trip_id);
    CREATE INDEX IF NOT EXISTS idx_trip_date_votes_user_id ON trip_date_votes(user_id);
    CREATE INDEX IF NOT EXISTS idx_trip_invites_trip_id ON trip_invites(trip_id);
    CREATE INDEX IF NOT EXISTS idx_trip_places_trip_id ON trip_places(trip_id);
    CREATE INDEX IF NOT EXISTS idx_trip_lists_trip_id ON trip_lists(trip_id);
    CREATE INDEX IF NOT EXISTS idx_trip_list_items_list_id ON trip_list_items(list_id);
  `);
  if (!tableHasColumn(db.prepare('PRAGMA table_info(trip_lists)').all(), 'activity_order')) {
    db.transaction(() => {
      db.exec(`
        ALTER TABLE trip_lists ADD COLUMN activity_order INTEGER NOT NULL DEFAULT 0;
        WITH ranked AS (
          SELECT l.id, ROW_NUMBER() OVER (
            PARTITION BY l.trip_id
            ORDER BY MAX(COALESCE(l.created_at, ''), COALESCE((SELECT MAX(i.created_at) FROM trip_list_items i WHERE i.list_id = l.id), '')), l.id
          ) AS position
          FROM trip_lists l
        )
        UPDATE trip_lists SET activity_order = (SELECT position FROM ranked WHERE ranked.id = trip_lists.id);
      `);
    })();
  }
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS trip_list_activity_insert AFTER INSERT ON trip_lists
    BEGIN
      UPDATE trip_lists SET activity_order = (SELECT COALESCE(MAX(activity_order), 0) + 1 FROM trip_lists WHERE trip_id = NEW.trip_id)
      WHERE id = NEW.id;
    END;
    CREATE TRIGGER IF NOT EXISTS trip_list_activity_rename AFTER UPDATE OF name ON trip_lists
    WHEN OLD.name IS NOT NEW.name
    BEGIN
      UPDATE trip_lists SET activity_order = (SELECT COALESCE(MAX(activity_order), 0) + 1 FROM trip_lists WHERE trip_id = NEW.trip_id)
      WHERE id = NEW.id;
    END;
    CREATE TRIGGER IF NOT EXISTS trip_list_activity_item_insert AFTER INSERT ON trip_list_items
    BEGIN
      UPDATE trip_lists SET activity_order = (SELECT COALESCE(MAX(activity_order), 0) + 1 FROM trip_lists WHERE trip_id = (SELECT trip_id FROM trip_lists WHERE id = NEW.list_id))
      WHERE id = NEW.list_id;
    END;
    CREATE TRIGGER IF NOT EXISTS trip_list_activity_item_update AFTER UPDATE ON trip_list_items
    BEGIN
      UPDATE trip_lists SET activity_order = (SELECT COALESCE(MAX(activity_order), 0) + 1 FROM trip_lists WHERE trip_id = (SELECT trip_id FROM trip_lists WHERE id = NEW.list_id))
      WHERE id = NEW.list_id;
    END;
    CREATE TRIGGER IF NOT EXISTS trip_list_activity_item_delete AFTER DELETE ON trip_list_items
    BEGIN
      UPDATE trip_lists SET activity_order = (SELECT COALESCE(MAX(activity_order), 0) + 1 FROM trip_lists WHERE trip_id = (SELECT trip_id FROM trip_lists WHERE id = OLD.list_id))
      WHERE id = OLD.list_id;
    END;
  `);
  if (!tableHasColumn(db.prepare('PRAGMA table_info(trip_list_items)').all(), 'sort')) {
    db.exec('ALTER TABLE trip_list_items ADD COLUMN sort INTEGER NOT NULL DEFAULT 0');
  }
  const tripPlaceColumns = db.prepare('PRAGMA table_info(trip_places)').all();
  if (tableHasColumn(tripPlaceColumns, 'aspect')) {
    db.exec('ALTER TABLE trip_places DROP COLUMN aspect');
  }
  if (tableHasColumn(db.prepare('PRAGMA table_info(trip_places)').all(), 'approach_min')) {
    db.exec('ALTER TABLE trip_places DROP COLUMN approach_min');
  }
  if (tableHasColumn(tripPlaceColumns, 'kind')) {
    db.transaction(() => {
      const legacyRouteTriggers = new Set(db.prepare(`
        SELECT name FROM sqlite_master
        WHERE type = 'trigger' AND tbl_name = 'trip_routes'
          AND name IN ('trip_routes_require_crag_insert', 'trip_routes_require_crag_update')
      `).all().map((trigger) => trigger.name));
      db.exec(`
        DROP TRIGGER IF EXISTS trip_routes_require_crag_insert;
        DROP TRIGGER IF EXISTS trip_routes_require_crag_update;
        DROP TRIGGER IF EXISTS trip_places_delete_routes_on_kind_change;
        ALTER TABLE trip_places DROP COLUMN kind;
      `);
      if (legacyRouteTriggers.has('trip_routes_require_crag_insert')) {
        db.exec(`
          CREATE TRIGGER IF NOT EXISTS trip_routes_require_trip_insert
          BEFORE INSERT ON trip_routes BEGIN
            SELECT RAISE(ABORT, 'route place must belong to the trip')
            WHERE NOT EXISTS (SELECT 1 FROM trip_places WHERE id = NEW.place_id AND trip_id = NEW.trip_id);
          END;
        `);
      }
      if (legacyRouteTriggers.has('trip_routes_require_crag_update')) {
        db.exec(`
          CREATE TRIGGER IF NOT EXISTS trip_routes_require_trip_update
          BEFORE UPDATE OF trip_id, place_id ON trip_routes BEGIN
            SELECT RAISE(ABORT, 'route place must belong to the trip')
            WHERE NOT EXISTS (SELECT 1 FROM trip_places WHERE id = NEW.place_id AND trip_id = NEW.trip_id);
          END;
        `);
      }
    })();
  }
  if (!tableHasColumn(tripPlaceColumns, 'show_weather')) {
    db.transaction(() => {
      db.exec('ALTER TABLE trip_places ADD COLUMN show_weather INTEGER NOT NULL DEFAULT 0 CHECK (show_weather IN (0, 1))');
      db.exec(`
        UPDATE trip_places SET show_weather = id IN (
          SELECT id FROM (
            SELECT id, ROW_NUMBER() OVER (PARTITION BY trip_id ORDER BY sort, id) AS position
            FROM trip_places
          ) WHERE position <= 3
        )
      `);
    })();
  }
  if (!tableHasColumn(tripPlaceColumns, 'is_main')) {
    db.transaction(() => {
      db.exec(`
        ALTER TABLE trip_places ADD COLUMN is_main INTEGER NOT NULL DEFAULT 0 CHECK (is_main IN (0, 1));
        UPDATE trip_places SET is_main = 1 WHERE id IN (
          SELECT id FROM (
            SELECT id, ROW_NUMBER() OVER (PARTITION BY trip_id ORDER BY sort, id) AS position
            FROM trip_places
          ) WHERE position = 1
        );
        UPDATE trip_places SET show_weather = 0 WHERE id IN (
          SELECT id FROM (
            SELECT id, ROW_NUMBER() OVER (PARTITION BY trip_id ORDER BY sort, id) AS position
            FROM trip_places WHERE show_weather = 1
          ) WHERE position > 3
        );
      `);
    })();
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_trip_places_main ON trip_places(trip_id) WHERE is_main = 1');
  if (!tableHasColumn(db.prepare('PRAGMA table_info(trips)').all(), 'theme_color')) {
    db.exec('ALTER TABLE trips ADD COLUMN theme_color TEXT');
  }
  if (!tableHasColumn(db.prepare('PRAGMA table_info(trips)').all(), 'notes')) {
    db.exec('ALTER TABLE trips ADD COLUMN notes TEXT');
  }
  if (!tableHasColumn(db.prepare('PRAGMA table_info(trips)').all(), 'slug')) {
    db.exec('ALTER TABLE trips ADD COLUMN slug TEXT');
  }
  if (!tableHasColumn(db.prepare('PRAGMA table_info(trips)').all(), 'archived_at')) {
    db.exec('ALTER TABLE trips ADD COLUMN archived_at DATETIME');
  }
  db.transaction(() => {
    const usedSlugs = new Set(db.prepare("SELECT slug FROM trips WHERE slug IS NOT NULL AND TRIM(slug) != ''").all().map((row) => row.slug));
    const missing = db.prepare(`
      SELECT t.id, t.name, g.name AS group_name, g.slug AS group_slug
      FROM trips t LEFT JOIN groups g ON g.id = t.group_id
      WHERE t.slug IS NULL OR TRIM(t.slug) = ''
      ORDER BY CASE WHEN g.id IS NOT NULL THEN 0 ELSE 1 END, t.id
    `).all();
    const update = db.prepare('UPDATE trips SET name = ?, slug = ? WHERE id = ?');
    for (const trip of missing) {
      const name = trip.group_name ?? trip.name;
      const slug = createUniqueSlug(trip.group_slug || slugifyGroupName(name), (candidate) => isReservedTripSlug(candidate) || usedSlugs.has(candidate));
      update.run(name, slug, trip.id);
      usedSlugs.add(slug);
    }
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_trips_slug ON trips(slug)');
  })();
  db.exec(`
    UPDATE trip_participants
    SET interest = 'yes'
    WHERE interest IS NOT 'yes'
      AND EXISTS (
        SELECT 1 FROM trips
        WHERE trips.id = trip_participants.trip_id
          AND trips.created_by = trip_participants.user_id
          AND trips.status = 'proposal'
      )
  `);
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS sync_group_member_to_trip
    AFTER INSERT ON group_members
    BEGIN
      INSERT INTO trip_participants (trip_id, user_id, joined_at)
      SELECT id, NEW.user_id, NEW.joined_at
      FROM trips
      WHERE group_id = NEW.group_id AND status = 'confirmed'
      ON CONFLICT(trip_id, user_id) DO NOTHING;
    END;

    INSERT INTO trip_participants (trip_id, user_id, joined_at)
    SELECT t.id, gm.user_id, gm.joined_at
    FROM trips t
    JOIN group_members gm ON gm.group_id = t.group_id
    WHERE t.status = 'confirmed'
    ON CONFLICT(trip_id, user_id) DO NOTHING;
  `);
}

export function initializeDatabase() {
  ensureUsersSchemaForPasskeys();

  createCoreSchema();
  if (!tableHasColumn(db.prepare('PRAGMA table_info(push_subscriptions)').all(), 'app')) {
    db.exec("ALTER TABLE push_subscriptions ADD COLUMN app TEXT NOT NULL DEFAULT 'kvitt'");
  }
  ensureUsersTableColumns();
  backfillMissingAvatarIcons(db);
  ensureGroupColumnsAndSlugs();
  ensureExpenseColumnsAndData();
  ensurePasskeyColumnsAndSeedCategories();
  createTripSchema();

  ensureRegistrationAccessToken();
}
