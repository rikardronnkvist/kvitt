import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { getOAuthProtectedResourceMetadataUrl } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

const require = createRequire(import.meta.url);
const { version } = require('../package.json');

const baseUrl = process.env.KVITT_BASE_URL?.replace(/\/$/u, '');
const publicUrl = process.env.KVITT_PUBLIC_URL?.replace(/\/$/u, '');
const resourceUrl = process.env.MCP_RESOURCE_URL?.replace(/\/$/u, '')
  || (publicUrl ? `${publicUrl}/mcp` : null);
const port = Number(process.env.PORT) || 3001;
const supportedScopes = ['groups:read', 'expenses:read', 'settlements:read', 'expenses:write', 'groups:write', 'trips:read', 'trips:write'];
const defaultScopes = [...supportedScopes];
const tokenCacheTtlMs = 60_000;
const allowedOrigins = new Set(
  (process.env.MCP_ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
);

if (!baseUrl || !publicUrl || !resourceUrl) {
  throw new Error('KVITT_BASE_URL och KVITT_PUBLIC_URL måste vara satta.');
}

const resourceMetadataUrl = getOAuthProtectedResourceMetadataUrl(new URL('/mcp', `${publicUrl}/`));
const tokenCache = new Map();

async function request(accessToken, path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body.error || `Kvitt API svarade med ${response.status}.`);
  }
  return body;
}

function textResult(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function errorResult(error) {
  return { content: [{ type: 'text', text: error.message }], isError: true };
}

async function fetchIdentity(accessToken) {
  const response = await fetch(`${baseUrl}/api/auth/mcp/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (response.status === 401 || response.status === 403) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Kvitt API token validation failed with ${response.status}.`);
  }

  const identity = await response.json();
  const tokenType = accessToken.startsWith('kvitt_oat_') ? 'oauth' : 'pat';
  if ((tokenType === 'oauth' && identity.token?.type !== 'oauth')
    || (tokenType === 'pat' && identity.token?.type === 'oauth')) {
    return null;
  }
  const credentialId = tokenType === 'oauth' ? identity.token?.grant_id : identity.token?.id;
  const clientId = tokenType === 'oauth' ? identity.token?.client_id : `pat:${credentialId}`;
  const expiresAt = Number.isInteger(identity.token?.expires_at)
    ? identity.token.expires_at
    : Number.MAX_SAFE_INTEGER;
  if (!Number.isInteger(identity.user?.id)
    || !credentialId
    || !clientId
    || !Array.isArray(identity.token?.scopes)) {
    return null;
  }

  return {
    clientId,
    expiresAt,
    scopes: identity.token.scopes,
    extra: {
      userId: identity.user.id,
      credentialId,
      credentialType: tokenType,
    },
  };
}

const tokenVerifier = {
  async verifyAccessToken(token) {
    const cacheKey = crypto.createHash('sha256').update(token).digest('hex');
    const now = Date.now();
    for (const [key, entry] of tokenCache) {
      if (entry.expiresAt <= now) {
        tokenCache.delete(key);
      }
    }
    const cached = tokenCache.get(cacheKey);
    if (cached?.expiresAt > now) {
      return { ...cached.authInfo, token };
    }
    if (cached) {
      tokenCache.delete(cacheKey);
    }

    const authInfo = await fetchIdentity(token);
    if (!authInfo) {
      return null;
    }
    tokenCache.set(cacheKey, {
      authInfo,
      expiresAt: Math.min(now + tokenCacheTtlMs, authInfo.expiresAt * 1000),
    });
    return { ...authInfo, token };
  },
};

function sendAuthError(res, { invalidToken = false } = {}) {
  const params = [`resource_metadata="${resourceMetadataUrl}"`, `scope="${defaultScopes.join(' ')}"`];
  if (invalidToken) {
    params.splice(1, 0, 'error="invalid_token"');
  }
  res.set('WWW-Authenticate', `Bearer ${params.join(', ')}`);
  return res.status(401).json({ error: invalidToken ? 'invalid_token' : 'unauthorized' });
}

async function authenticate(req, res, next) {
  const header = req.headers.authorization;
  if (!header) {
    return sendAuthError(res);
  }

  const match = /^Bearer\s+(\S+)$/iu.exec(header);
  const token = match?.[1];
  if (!token || (!token.startsWith('kvitt_pat_') && !token.startsWith('kvitt_oat_'))) {
    return sendAuthError(res, { invalidToken: true });
  }

  try {
    const authInfo = await tokenVerifier.verifyAccessToken(token);
    if (!authInfo || authInfo.expiresAt <= Date.now() / 1000) {
      return sendAuthError(res, { invalidToken: true });
    }
    req.auth = authInfo;
    return next();
  } catch (error) {
    return next(error);
  }
}

function isAllowedOrigin(req) {
  const origin = req.headers.origin;
  return !origin || allowedOrigins.has(origin);
}

function compactExpense(expense) {
  return {
    id: expense.id,
    group_id: expense.group_id,
    title: expense.title,
    amount: expense.amount,
    distance_mil: expense.distance_mil ?? null,
    currency: expense.currency,
    category_id: expense.category_id,
    occurred_at: expense.occurred_at,
    paid_by_user_id: expense.paid_by_user_id,
    notes: expense.notes,
    splits: expense.splits.map(({ user_id: userId, amount_owed: amountOwed }) => ({ user_id: userId, amount_owed: amountOwed })),
  };
}

function compactSettlement(settlement) {
  return {
    id: settlement.id,
    group_id: settlement.group_id,
    payer_id: settlement.payer_id,
    receiver_id: settlement.receiver_id,
    amount: settlement.amount,
    settled_at: settlement.settled_at,
  };
}

function authenticatedRequest(extra, path, options) {
  if (!extra.authInfo?.token) {
    throw new Error('MCP request is missing authentication context.');
  }
  return request(extra.authInfo.token, path, options);
}

// Advertised in serverInfo (MCP spec 2025-11-25, SEP-973) so clients can show
// the Kvitt logo instead of guessing a favicon from the registrable domain.
const serverIcons = [
  { src: `${publicUrl}/icon-192-v2.png`, mimeType: 'image/png', sizes: ['192x192'] },
  { src: `${publicUrl}/icon-512-v2.png`, mimeType: 'image/png', sizes: ['512x512'] },
];

function createServer() {
  const server = new McpServer({
    name: 'kvitt',
    title: 'Kvitt',
    version,
    websiteUrl: publicUrl,
    icons: serverIcons,
  }, {
    instructions: 'When the user does not name a group, omit group_id in create_expense; the most recently used group is chosen. Always tell the user which group the expense was added to.',
  });

server.registerTool('list_groups', {
  description: 'List groups available to the authenticated Kvitt user. is_default marks the group used when group_id is omitted from create_expense. current_user_balance is whole currency units: positive means the current user is owed money; negative means they owe money.',
  annotations: { readOnlyHint: true },
}, async (extra) => {
  try {
    return textResult(await authenticatedRequest(extra, '/api/groups'));
  } catch (error) {
    return errorResult(error);
  }
});

server.registerTool('get_group', {
  description: 'Get group details and members for a group where the authenticated Kvitt user is a member.',
  annotations: { readOnlyHint: true },
  inputSchema: { group_id: z.union([z.coerce.number().int().positive(), z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u)]) },
}, async ({ group_id: groupId }, extra) => {
  try {
    return textResult(await authenticatedRequest(extra, `/api/groups/${encodeURIComponent(groupId)}`));
  } catch (error) {
    return errorResult(error);
  }
});

server.registerTool('list_trips', {
  description: 'List trips available to the authenticated user. Requires trips:read. Use the trip id with list_trip_lists, list_places and other trip tools.',
  annotations: { readOnlyHint: true },
}, async (extra) => {
  try {
    return textResult(await authenticatedRequest(extra, '/api/trips'));
  } catch (error) {
    return errorResult(error);
  }
});

server.registerTool('list_trip_lists', {
  description: 'List shared lists and their items for a trip. Requires trips:read and trip membership; confirmed trips also require linked group membership.',
  annotations: { readOnlyHint: true },
  inputSchema: { trip_id: z.coerce.number().int().positive() },
}, async ({ trip_id: tripId }, extra) => {
  try {
    return textResult(await authenticatedRequest(extra, `/api/trips/${tripId}/lists`));
  } catch (error) {
    return errorResult(error);
  }
});

server.registerTool('create_trip_list', {
  description: 'Create a shared list on a trip. Use list_trips to find the trip ID. Requires trips:write and trip membership; confirmed trips also require linked group membership.',
  annotations: { destructiveHint: false },
  inputSchema: {
    trip_id: z.coerce.number().int().positive(),
    name: z.string().trim().min(1).max(64),
  },
}, async ({ trip_id: tripId, name }, extra) => {
  try {
    return textResult(await authenticatedRequest(extra, `/api/trips/${tripId}/lists`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    }));
  } catch (error) {
    return errorResult(error);
  }
});

server.registerTool('add_trip_list_item', {
  description: 'Add an item to an existing shared trip list. Use list_trips and list_trip_lists to find the trip and list IDs. Requires trips:write and trip membership; confirmed trips also require linked group membership.',
  annotations: { destructiveHint: false },
  inputSchema: {
    trip_id: z.coerce.number().int().positive(),
    list_id: z.coerce.number().int().positive(),
    text: z.string().trim().min(1).max(64),
  },
}, async ({ trip_id: tripId, list_id: listId, text }, extra) => {
  try {
    return textResult(await authenticatedRequest(extra, `/api/trips/${tripId}/lists/${listId}/items`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    }));
  } catch (error) {
    return errorResult(error);
  }
});

const tripListItemResponseSchema = z.object({
  id: z.number().int().positive(),
  text: z.string(),
  checked: z.boolean(),
  checked_by: z.object({ id: z.number().int().positive(), full_name: z.string() }).nullable(),
}).passthrough();

server.registerTool('add_trip_list_items', {
  description: 'Add multiple items to an existing shared trip list, in order. Requires trips:write and trip membership; confirmed trips also require linked group membership. On failure, returns added_items, the current_item with unknown outcome, and remaining_items; check the list before retrying.',
  annotations: { destructiveHint: false },
  inputSchema: {
    trip_id: z.coerce.number().int().positive(),
    list_id: z.coerce.number().int().positive(),
    items: z.array(z.string().trim().min(1).max(64)).min(1),
  },
}, async ({ trip_id: tripId, list_id: listId, items }, extra) => {
  const addedItems = [];
  for (const [index, text] of items.entries()) {
    try {
      const item = await authenticatedRequest(extra, `/api/trips/${tripId}/lists/${listId}/items`, {
        method: 'POST',
        body: JSON.stringify({ text }),
      });
      addedItems.push(tripListItemResponseSchema.parse(item));
    } catch (error) {
      return {
        ...textResult({
          added_items: addedItems,
          current_item: text,
          current_item_status: 'unknown',
          remaining_items: items.slice(index + 1),
          error: error.message,
        }),
        isError: true,
      };
    }
  }
  return textResult(addedItems);
});

server.registerTool('list_places', {
  description: 'List places for a trip. Requires trip membership; confirmed trips also require linked group membership.',
  annotations: { readOnlyHint: true },
  inputSchema: { trip_id: z.coerce.number().int().positive() },
}, async ({ trip_id: tripId }, extra) => {
  try {
    return textResult(await authenticatedRequest(extra, `/api/trips/${tripId}/places`));
  } catch (error) {
    return errorResult(error);
  }
});

server.registerTool('resolve_place', {
  description: 'Resolve decimal coordinates or a Google Maps link to coordinates and, when available, a name and URL without saving it. Requires trips:write; use the result with add_place.',
  annotations: { readOnlyHint: true },
  inputSchema: {
    trip_id: z.coerce.number().int().positive(),
    input: z.string().trim().min(1).max(8192),
  },
}, async ({ trip_id: tripId, input }, extra) => {
  try {
    return textResult(await authenticatedRequest(extra, `/api/trips/${tripId}/places/resolve`, {
      method: 'POST',
      body: JSON.stringify({ input }),
    }));
  } catch (error) {
    return errorResult(error);
  }
});

server.registerTool('add_place', {
  description: 'Add a crag, accommodation, parking area or other place to a trip. Requires trips:write and trip membership; confirmed trips also require linked group membership. Use resolve_place first to extract coordinates from a Google Maps link.',
  annotations: { destructiveHint: false },
  inputSchema: {
    trip_id: z.coerce.number().int().positive(),
    name: z.string().trim().min(1).max(80),
    lat: z.coerce.number().finite().min(-90).max(90),
    lng: z.coerce.number().finite().min(-180).max(180),
    url: z.string().trim().url().optional(),
    notes: z.string().max(500).nullable().optional(),
    sort: z.coerce.number().int().optional(),
  },
}, async ({ trip_id: tripId, ...place }, extra) => {
  try {
    return textResult(await authenticatedRequest(extra, `/api/trips/${tripId}/places`, {
      method: 'POST',
      body: JSON.stringify(place),
    }));
  } catch (error) {
    return errorResult(error);
  }
});

server.registerTool('create_group', {
  description: 'Create a new Kvitt group. The authenticated user becomes the creator and first member. Optionally provide member_names: unique exact matches to existing Kvitt users are added directly; other names become placeholders that members can claim when accepting an invite. Requires permission to manage groups.',
  annotations: { destructiveHint: false },
  inputSchema: {
    name: z.string().trim().min(1).max(100),
    mileage_rate: z.coerce.number().positive().max(1000).optional(),
    member_names: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
  },
}, async (group, extra) => {
  try {
    return textResult(await authenticatedRequest(extra, '/api/groups', {
      method: 'POST',
      body: JSON.stringify(group),
    }));
  } catch (error) {
    return errorResult(error);
  }
});

server.registerTool('search_users', {
  description: 'Search Kvitt users by name who are not yet members of the given group. Use the returned id with add_group_member. The authenticated user must be a member of the group.',
  annotations: { readOnlyHint: true },
  inputSchema: {
    group_id: z.coerce.number().int().positive(),
    query: z.string().trim().min(1).max(100),
  },
}, async ({ group_id: groupId, query }, extra) => {
  try {
    const params = new URLSearchParams({ query });
    return textResult(await authenticatedRequest(extra, `/api/groups/${groupId}/member-search?${params}`));
  } catch (error) {
    return errorResult(error);
  }
});

server.registerTool('add_group_member', {
  description: 'Add an existing Kvitt user (id from search_users) to a group where the authenticated user is a member. Requires permission to manage groups.',
  annotations: { destructiveHint: false },
  inputSchema: {
    group_id: z.coerce.number().int().positive(),
    user_id: z.coerce.number().int().positive(),
  },
}, async ({ group_id: groupId, user_id: userId }, extra) => {
  try {
    return textResult(await authenticatedRequest(extra, `/api/groups/${groupId}/members`, {
      method: 'POST',
      body: JSON.stringify({ user_id: userId }),
    }));
  } catch (error) {
    return errorResult(error);
  }
});

server.registerTool('add_placeholder_member', {
  description: 'Add a placeholder member by name to a group, for someone who does not have a Kvitt account. Only the group creator can do this. Prefer search_users and add_group_member when the person already uses Kvitt. Requires permission to manage groups.',
  annotations: { destructiveHint: false },
  inputSchema: {
    group_id: z.coerce.number().int().positive(),
    display_name: z.string().trim().min(1).max(100),
  },
}, async ({ group_id: groupId, display_name: displayName }, extra) => {
  try {
    return textResult(await authenticatedRequest(extra, `/api/groups/${groupId}/members/placeholder`, {
      method: 'POST',
      body: JSON.stringify({ display_name: displayName }),
    }));
  } catch (error) {
    return errorResult(error);
  }
});

server.registerTool('list_expense_categories', {
  description: 'List available Kvitt expense categories with a description of what belongs in each one. Read the descriptions before choosing category_id for an expense.',
  annotations: { readOnlyHint: true },
}, async (extra) => {
  try {
    return textResult(await authenticatedRequest(extra, '/api/expenses/categories'));
  } catch (error) {
    return errorResult(error);
  }
});

server.registerTool('list_expenses', {
  description: 'List expenses in a group where the authenticated Kvitt user is a member. Amounts are whole currency units. Results are ordered newest first; member names are available from get_group.',
  annotations: { readOnlyHint: true },
  inputSchema: { group_id: z.coerce.number().int().positive() },
}, async ({ group_id: groupId }, extra) => {
  try {
    const expenses = await authenticatedRequest(extra, `/api/expenses/${groupId}`);
    return textResult(expenses.map(compactExpense));
  } catch (error) {
    return errorResult(error);
  }
});

server.registerTool('create_expense', {
  description: "Create a persistent expense in a group where the authenticated Kvitt user is a member. Amounts are whole currency units. Choose category_id from list_expense_categories based on the category descriptions. The Bil category is only for mileage reimbursement when driving your own car; distance_mil (a whole number of mil, at least 1) is optional and should be given when the distance is known; parking, tolls, fuel and charging are not Bil. If group_id is omitted, the user's most recently used group (is_default in list_groups) is used. If paid_by_user_id is omitted, the authenticated user is the payer. If splits are omitted, the expense is split equally across all members and any remainder is assigned in member order. Requires permission to create expenses.",
  annotations: { destructiveHint: false },
  inputSchema: {
    group_id: z.coerce.number().int().positive().optional(),
    title: z.string().trim().min(1).max(200),
    amount: z.coerce.number().int().positive(),
    distance_mil: z.coerce.number().int().positive().optional(),
    paid_by_user_id: z.coerce.number().int().positive().optional(),
    currency: z.string().trim().min(1).max(10).default('SEK'),
    category_id: z.coerce.number().int().positive().optional(),
    occurred_at: z.string().trim().optional(),
    notes: z.string().trim().max(1000).optional(),
    splits: z.array(z.object({
      user_id: z.coerce.number().int().positive(),
      amount_owed: z.coerce.number().int().positive(),
    })).optional(),
  },
}, async ({ group_id: requestedGroupId, paid_by_user_id: requestedPayerId, ...expense }, extra) => {
  try {
    let groupId = requestedGroupId;
    let groupName;
    if (groupId === undefined) {
      const groups = await authenticatedRequest(extra, '/api/groups');
      const defaultGroup = groups.find((group) => group.is_default === true);
      if (!defaultGroup) {
        return errorResult(new Error('Ingen standardgrupp hittades. Ange group_id (se list_groups).'));
      }
      groupId = defaultGroup.id;
      groupName = defaultGroup.name;
    }

    if (!groupName) {
      const group = await authenticatedRequest(extra, `/api/groups/${encodeURIComponent(groupId)}`);
      groupName = group.name;
    }

    const createdExpense = await authenticatedRequest(extra, `/api/expenses/${groupId}`, {
      method: 'POST',
      body: JSON.stringify({
        ...expense,
        paid_by_user_id: requestedPayerId ?? extra.authInfo.extra.userId,
      }),
    });
    return textResult({ ...createdExpense, group_name: groupName });
  } catch (error) {
    return errorResult(error);
  }
});

const expenseInputSchema = {
  group_id: z.coerce.number().int().positive(),
  expense_id: z.coerce.number().int().positive(),
  title: z.string().trim().min(1).max(200),
  amount: z.coerce.number().int().positive(),
  distance_mil: z.coerce.number().int().positive().optional(),
  paid_by_user_id: z.coerce.number().int().positive(),
  currency: z.string().trim().min(1).max(10).default('SEK'),
  category_id: z.coerce.number().int().positive().optional(),
  occurred_at: z.string().trim().optional(),
  notes: z.string().trim().max(1000).optional(),
  splits: z.array(z.object({
    user_id: z.coerce.number().int().positive(),
    amount_owed: z.coerce.number().int().positive(),
  })).optional(),
};

server.registerTool('update_expense', {
  description: 'Replace an existing expense in a group where the authenticated Kvitt user is a member. The complete expense payload is required; amounts are whole currency units. Choose category_id from list_expense_categories based on the category descriptions. The Bil category is only for mileage reimbursement; distance_mil (a whole number of mil, at least 1) is optional, and if omitted the stored distance is kept.',
  annotations: { destructiveHint: false },
  inputSchema: expenseInputSchema,
}, async ({ group_id: groupId, expense_id: expenseId, ...expense }, extra) => {
  try {
    return textResult(await authenticatedRequest(extra, `/api/expenses/${groupId}/${expenseId}`, {
      method: 'PUT',
      body: JSON.stringify(expense),
    }));
  } catch (error) {
    return errorResult(error);
  }
});

server.registerTool('delete_expense', {
  description: 'Permanently delete an expense in a group where the authenticated Kvitt user is a member. Use only to undo an incorrect entry.',
  annotations: { destructiveHint: true },
  inputSchema: {
    group_id: z.coerce.number().int().positive(),
    expense_id: z.coerce.number().int().positive(),
  },
}, async ({ group_id: groupId, expense_id: expenseId }, extra) => {
  try {
    await authenticatedRequest(extra, `/api/expenses/${groupId}/${expenseId}`, { method: 'DELETE' });
    return textResult({ deleted: true, expense_id: expenseId });
  } catch (error) {
    return errorResult(error);
  }
});

server.registerTool('whoami', {
  description: 'Get the identity of the authenticated Kvitt user.',
  annotations: { readOnlyHint: true },
}, async (extra) => {
  try {
    return textResult(await authenticatedRequest(extra, '/api/auth/mcp/me'));
  } catch (error) {
    return errorResult(error);
  }
});

server.registerTool('list_settlements', {
  description: 'List recorded settlements for a group where the authenticated Kvitt user is a member. Amounts are whole currency units.',
  annotations: { readOnlyHint: true },
  inputSchema: { group_id: z.coerce.number().int().positive() },
}, async ({ group_id: groupId }, extra) => {
  try {
    const settlements = await authenticatedRequest(extra, `/api/settlements/${groupId}`);
    return textResult(settlements.map(compactSettlement));
  } catch (error) {
    return errorResult(error);
  }
});

  server.registerTool('get_balances', {
  description: 'Get simplified settlement suggestions for a group. Each item says who should pay whom and how much, in whole currency units.',
  annotations: { readOnlyHint: true },
  inputSchema: { group_id: z.coerce.number().int().positive() },
  }, async ({ group_id: groupId }, extra) => {
  try {
    const balances = await authenticatedRequest(extra, `/api/settlements/${groupId}/balances`);
    return textResult(balances.map((balance) => ({
      from_user_id: balance.from.id,
      to_user_id: balance.to.id,
      amount: balance.amount,
    })));
  } catch (error) {
      return errorResult(error);
    }
  });

  return server;
}

const app = express();
const sessions = new Map();

app.disable('x-powered-by');
// Same default as the backend: rate limits must see the client behind Traefik, not Traefik itself.
app.set('trust proxy', process.env.TRUST_PROXY?.trim() || 'loopback, linklocal, uniquelocal');
app.use(express.json({ limit: '256kb' }));
const mcpRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

app.get('/healthz', (_req, res) => {
  res.json({ status: 'ok' });
});

const protectedResourceMetadata = {
  resource: resourceUrl,
  authorization_servers: [publicUrl],
  scopes_supported: supportedScopes,
  bearer_methods_supported: ['header'],
  resource_name: 'Kvitt',
};

app.get('/.well-known/oauth-protected-resource/mcp', (_req, res) => {
  res.json(protectedResourceMetadata);
});
app.get('/.well-known/oauth-protected-resource', (_req, res) => {
  res.json(protectedResourceMetadata);
});

app.use('/mcp', mcpRateLimit, authenticate, async (req, res, next) => {
  try {
    if (!isAllowedOrigin(req)) {
      return res.status(403).json({ error: 'Origin is not allowed.' });
    }

    const sessionId = req.headers['mcp-session-id'];
    let session = sessionId ? sessions.get(sessionId) : null;
    const requestIdentity = {
      userId: req.auth.extra.userId,
      credentialId: req.auth.extra.credentialId,
      credentialType: req.auth.extra.credentialType,
    };

    if (session
      && (session.identity.userId !== requestIdentity.userId
        || session.identity.credentialId !== requestIdentity.credentialId
        || session.identity.credentialType !== requestIdentity.credentialType)) {
      return sendAuthError(res, { invalidToken: true });
    }

    if (!session) {
      if (req.method !== 'POST' || req.body?.method !== 'initialize') {
        return res.status(400).json({ error: 'MCP session is required.' });
      }

      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => crypto.randomUUID(),
        onsessioninitialized: (newSessionId) => {
          sessions.set(newSessionId, { identity: requestIdentity, transport });
        },
      });
      transport.onclose = () => {
        if (transport.sessionId) {
          sessions.delete(transport.sessionId);
        }
      };
      session = { identity: requestIdentity, transport };
      await createServer().connect(transport);
    }

    await session.transport.handleRequest(req, res, req.body);

    if (req.method === 'DELETE' && sessionId) {
      sessions.delete(sessionId);
    }
  } catch (error) {
    next(error);
  }
});

app.use((error, _req, res, _next) => {
  console.error(error.message);
  if (!res.headersSent) {
    res.status(500).json({ error: 'MCP server error.' });
  }
});

export function startServer() {
  return app.listen(port, () => {
    console.log(`Kvitt MCP v${version} listening on port ${port}`);
  });
}

export { app, protectedResourceMetadata, resourceMetadataUrl, tokenVerifier };

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  startServer();
}
