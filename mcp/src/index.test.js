import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import express from 'express';

const publicUrl = 'https://kvitt.example';
const futureExpiry = Math.floor(Date.now() / 1000) + 3600;
const identities = new Map([
  ['kvitt_pat_test', {
    user: { id: 7, full_name: 'Pat User', user_handle: 'pat-user' },
    token: { id: 'pat-id', scopes: ['groups:read'] },
  }],
  ['kvitt_pat_trip', {
    user: { id: 7, full_name: 'Pat User', user_handle: 'pat-user' },
    token: { id: 'trip-pat-id', scopes: ['trips:read', 'trips:write'] },
  }],
  ['kvitt_oat_trip', {
    user: { id: 8, full_name: 'OAuth User', user_handle: 'oauth-user' },
    token: {
      type: 'oauth', id: 'trip-access-id', grant_id: 'trip-grant-id', client_id: 'trip-client-id',
      expires_at: futureExpiry, scopes: ['trips:read', 'trips:write'],
    },
  }],
  ['kvitt_oat_first', {
    user: { id: 8, full_name: 'OAuth User', user_handle: 'oauth-user' },
    token: {
      type: 'oauth',
      id: 'access-id-1',
      grant_id: 'grant-id',
      client_id: 'client-id',
      expires_at: futureExpiry,
      scopes: ['groups:read'],
    },
  }],
  ['kvitt_oat_refreshed', {
    user: { id: 8, full_name: 'OAuth User', user_handle: 'oauth-user' },
    token: {
      type: 'oauth',
      id: 'access-id-2',
      grant_id: 'grant-id',
      client_id: 'client-id',
      expires_at: futureExpiry,
      scopes: ['groups:read'],
    },
  }],
  ['kvitt_oat_other_grant', {
    user: { id: 8, full_name: 'OAuth User', user_handle: 'oauth-user' },
    token: {
      type: 'oauth',
      id: 'access-id-3',
      grant_id: 'other-grant-id',
      client_id: 'client-id',
      expires_at: futureExpiry,
      scopes: ['groups:read'],
    },
  }],
]);

const validationCounts = new Map();
let lastGroupsAuthorization;
let groupsResponse;
let groupsRequestCount;
let expenseRequests;
let groupDetailRequests;
let groupWriteRequests;
let placeRequests;
let tripRequests;
let backendServer;
let mcpServer;
let mcpUrl;

function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function close(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
}

function tokenFrom(req) {
  return req.headers.authorization?.replace(/^Bearer\s+/iu, '');
}

async function mcpRequest(token, body, sessionId) {
  return fetch(`${mcpUrl}/mcp`, {
    method: 'POST',
    headers: {
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
    },
    body: JSON.stringify(body),
  });
}

async function initialize(token) {
  const response = await mcpRequest(token, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'kvitt-mcp-test', version: '1.0.0' },
    },
  });
  assert.equal(response.status, 200);
  const sessionId = response.headers.get('mcp-session-id');
  assert.ok(sessionId);
  await response.text();
  return sessionId;
}

async function responseJson(response) {
  const body = await response.text();
  const data = body.split('\n')
    .find((line) => line.startsWith('data: '))
    ?.slice('data: '.length);
  return JSON.parse(data || body);
}

async function callTool(token, name, args) {
  const sessionId = await initialize(token);
  const initialized = await mcpRequest(token, {
    jsonrpc: '2.0',
    method: 'notifications/initialized',
  }, sessionId);
  assert.equal(initialized.status, 202);

  const response = await mcpRequest(token, {
    jsonrpc: '2.0',
    id: 100,
    method: 'tools/call',
    params: { name, arguments: args },
  }, sessionId);
  assert.equal(response.status, 200);
  return (await responseJson(response)).result;
}

before(async () => {
  const backend = express();
  backend.use(express.json());
  backend.get('/api/auth/mcp/me', (req, res) => {
    const token = tokenFrom(req);
    validationCounts.set(token, (validationCounts.get(token) || 0) + 1);
    const identity = identities.get(token);
    return identity ? res.json(identity) : res.status(401).json({ error: 'invalid' });
  });
  backend.get('/api/groups', (req, res) => {
    lastGroupsAuthorization = req.headers.authorization;
    groupsRequestCount += 1;
    res.json(groupsResponse);
  });
  backend.post('/api/groups', (req, res) => {
    groupWriteRequests.push({ path: req.path, body: req.body });
    res.status(201).json({ id: 11, slug: 'sundsvall-v40', created_by: 7, ...req.body });
  });
  backend.get('/api/groups/:groupId/member-search', (req, res) => {
    groupWriteRequests.push({ path: req.path, query: req.query });
    res.json([{ id: 5, full_name: 'Petri' }]);
  });
  backend.post('/api/groups/:groupId/members', (req, res) => {
    groupWriteRequests.push({ path: req.path, body: req.body });
    res.status(201).json({ id: req.body.user_id, full_name: 'Petri' });
  });
  backend.post('/api/groups/:groupId/members/placeholder', (req, res) => {
    groupWriteRequests.push({ path: req.path, body: req.body });
    res.status(201).json({ id: 99, full_name: req.body.display_name, is_placeholder: 1 });
  });
  backend.use('/api/trips', (req, res, next) => {
    const identity = identities.get(tokenFrom(req));
    const scope = req.method === 'GET' ? 'trips:read' : 'trips:write';
    if (!identity?.token.scopes.includes(scope)) return res.status(403).json({ error: 'Saknar resebehörighet.' });
    tripRequests.push({ method: req.method, path: req.originalUrl, body: req.body, authorization: req.headers.authorization });
    return next();
  });
  backend.get('/api/trips', (_req, res) => res.json([{ id: 11, name: 'Testresa', status: 'confirmed' }]));
  backend.get('/api/trips/:tripId/lists', (req, res) => {
    if (req.params.tripId !== '11') return res.status(404).json({ error: 'Resan hittades inte.' });
    return res.json([{ id: 22, name: 'Att handla', items: [] }]);
  });
  backend.post('/api/trips/:tripId/lists', (req, res) => {
    if (req.params.tripId !== '11') return res.status(404).json({ error: 'Resan hittades inte.' });
    return res.status(201).json({ id: 22, name: req.body.name, items: [] });
  });
  backend.post('/api/trips/:tripId/lists/:listId/items', (req, res) => {
    if (req.params.tripId !== '11' || req.params.listId !== '22') return res.status(404).json({ error: 'Listan hittades inte.' });
    if (req.body.text === 'Misslyckas') return res.status(500).json({ error: 'Testfel' });
    if (req.body.text === 'Ogiltigt svar') return res.status(201).send('invalid JSON');
    return res.status(201).json({ id: 33, text: req.body.text, checked: false, checked_by: null });
  });
  backend.post('/api/trips/:tripId/places/resolve', (req, res) => {
    return res.json({ lat: 59.1, lng: 18.2, name: 'Plats', url: req.body.input });
  });
  backend.post('/api/trips/:tripId/places', (req, res) => {
    placeRequests.push({ tripId: req.params.tripId, body: req.body });
    res.status(201).json({ id: 1, ...req.body });
  });
  backend.get('/api/groups/:groupId', (req, res) => {
    groupDetailRequests.push(req.params.groupId);
    res.json({ id: Number(req.params.groupId), name: `Group ${req.params.groupId}` });
  });
  backend.post('/api/expenses/:groupId', (req, res) => {
    expenseRequests.push({ groupId: req.params.groupId, body: req.body });
    res.status(201).json({ id: 42, group_id: Number(req.params.groupId), ...req.body });
  });
  backendServer = await listen(backend);

  const backendAddress = backendServer.address();
  process.env.KVITT_BASE_URL = `http://127.0.0.1:${backendAddress.port}`;
  process.env.KVITT_PUBLIC_URL = publicUrl;
  process.env.MCP_RESOURCE_URL = `${publicUrl}/mcp`;
  const { app } = await import('./index.js');
  mcpServer = await listen(app);
  mcpUrl = `http://127.0.0.1:${mcpServer.address().port}`;
});

beforeEach(() => {
  groupsResponse = [{ id: 1, name: 'Test group', is_default: true }];
  groupsRequestCount = 0;
  expenseRequests = [];
  groupDetailRequests = [];
  groupWriteRequests = [];
  placeRequests = [];
  tripRequests = [];
});

after(async () => {
  await close(mcpServer);
  await close(backendServer);
});

test('add_place forwards Markdown notes without trimming whitespace', async () => {
  const notes = '    code\n\n**Notes**  \nNext line';
  const result = await callTool('kvitt_pat_trip', 'add_place', {
    trip_id: 11, name: 'Place', lat: 59, lng: 18, notes,
  });
  assert.notEqual(result.isError, true);
  assert.deepEqual(placeRequests, [{ tripId: '11', body: { name: 'Place', lat: 59, lng: 18, notes } }]);
});

test('discovers trips and lists and adds an item with the caller token', async () => {
  const trips = await callTool('kvitt_pat_trip', 'list_trips', {});
  assert.deepEqual(JSON.parse(trips.content[0].text), [{ id: 11, name: 'Testresa', status: 'confirmed' }]);
  const lists = await callTool('kvitt_oat_trip', 'list_trip_lists', { trip_id: 11 });
  assert.deepEqual(JSON.parse(lists.content[0].text), [{ id: 22, name: 'Att handla', items: [] }]);
  const item = await callTool('kvitt_oat_trip', 'add_trip_list_item', { trip_id: 11, list_id: 22, text: ' Kaffe 2 paket ' });
  assert.deepEqual(JSON.parse(item.content[0].text), { id: 33, text: 'Kaffe 2 paket', checked: false, checked_by: null });
  assert.deepEqual(tripRequests.map(({ method, path, authorization }) => ({ method, path, authorization })), [
    { method: 'GET', path: '/api/trips', authorization: 'Bearer kvitt_pat_trip' },
    { method: 'GET', path: '/api/trips/11/lists', authorization: 'Bearer kvitt_oat_trip' },
    { method: 'POST', path: '/api/trips/11/lists/22/items', authorization: 'Bearer kvitt_oat_trip' },
  ]);
  assert.deepEqual(tripRequests[2].body, { text: 'Kaffe 2 paket' });
});

test('rejects invalid items and propagates trip scope or membership errors', async () => {
  assert.equal((await callTool('kvitt_pat_trip', 'add_trip_list_item', { trip_id: 11, list_id: 22, text: 'x'.repeat(65) })).isError, true);
  assert.equal((await callTool('kvitt_pat_trip', 'add_trip_list_item', { trip_id: 11, list_id: 22, text: '   ' })).isError, true);
  assert.equal(tripRequests.length, 0);
  assert.notEqual((await callTool('kvitt_pat_trip', 'add_trip_list_item', { trip_id: 11, list_id: 22, text: 'x'.repeat(64) })).isError, true);
  const missingScope = await callTool('kvitt_pat_test', 'list_trips', {});
  assert.equal(missingScope.isError, true);
  assert.equal(missingScope.content[0].text, 'Saknar resebehörighet.');
  const missingList = await callTool('kvitt_pat_trip', 'add_trip_list_item', { trip_id: 11, list_id: 99, text: 'Kaffe' });
  assert.equal(missingList.isError, true);
  assert.equal(missingList.content[0].text, 'Listan hittades inte.');
});

test('creates a trip list with the caller token and validates its name', async () => {
  const result = await callTool('kvitt_oat_trip', 'create_trip_list', { trip_id: 11, name: ' Att ta med ' });
  assert.deepEqual(JSON.parse(result.content[0].text), { id: 22, name: 'Att ta med', items: [] });
  assert.deepEqual(tripRequests, [{
    method: 'POST', path: '/api/trips/11/lists', body: { name: 'Att ta med' }, authorization: 'Bearer kvitt_oat_trip',
  }]);
  assert.equal((await callTool('kvitt_pat_trip', 'create_trip_list', { trip_id: 11, name: ' '.repeat(3) })).isError, true);
  assert.equal((await callTool('kvitt_pat_trip', 'create_trip_list', { trip_id: 11, name: 'x'.repeat(65) })).isError, true);
  assert.notEqual((await callTool('kvitt_pat_trip', 'create_trip_list', { trip_id: 11, name: 'x'.repeat(64) })).isError, true);
  const forbidden = await callTool('kvitt_pat_test', 'create_trip_list', { trip_id: 11, name: 'Nekad' });
  assert.equal(forbidden.isError, true);
  assert.equal(forbidden.content[0].text, 'Saknar resebehörighet.');
  const missingTrip = await callTool('kvitt_pat_trip', 'create_trip_list', { trip_id: 99, name: 'Nekad' });
  assert.equal(missingTrip.isError, true);
  assert.equal(missingTrip.content[0].text, 'Resan hittades inte.');
});

test('adds multiple validated trip list items in order', async () => {
  const args = { trip_id: 11, list_id: 22 };
  for (const items of [[], ['Kaffe', '  '], ['Kaffe', 'x'.repeat(65)]]) {
    assert.equal((await callTool('kvitt_pat_trip', 'add_trip_list_items', { ...args, items })).isError, true);
  }
  assert.equal(tripRequests.length, 0);
  const result = await callTool('kvitt_oat_trip', 'add_trip_list_items', { ...args, items: [' Kaffe ', 'x'.repeat(64)] });
  assert.deepEqual(JSON.parse(result.content[0].text).map((item) => item.text), ['Kaffe', 'x'.repeat(64)]);
  assert.deepEqual(tripRequests.map(({ method, path, body, authorization }) => ({ method, path, body, authorization })), [
    { method: 'POST', path: '/api/trips/11/lists/22/items', body: { text: 'Kaffe' }, authorization: 'Bearer kvitt_oat_trip' },
    { method: 'POST', path: '/api/trips/11/lists/22/items', body: { text: 'x'.repeat(64) }, authorization: 'Bearer kvitt_oat_trip' },
  ]);
});

test('reports partial additions and stops after an item fails', async () => {
  const result = await callTool('kvitt_pat_trip', 'add_trip_list_items', {
    trip_id: 11, list_id: 22, items: ['Kaffe', 'Misslyckas', 'Mjölk'],
  });
  assert.equal(result.isError, true);
  assert.deepEqual(JSON.parse(result.content[0].text), {
    added_items: [{ id: 33, text: 'Kaffe', checked: false, checked_by: null }],
    current_item: 'Misslyckas',
    current_item_status: 'unknown',
    remaining_items: ['Mjölk'],
    error: 'Testfel',
  });
  assert.deepEqual(tripRequests.map(({ body }) => body.text), ['Kaffe', 'Misslyckas']);
});

test('reports an unknown outcome if the backend returns an invalid item', async () => {
  const result = await callTool('kvitt_pat_trip', 'add_trip_list_items', {
    trip_id: 11, list_id: 22, items: ['Ogiltigt svar', 'Mjölk'],
  });
  assert.equal(result.isError, true);
  const error = JSON.parse(result.content[0].text);
  assert.deepEqual(error.added_items, []);
  assert.equal(error.current_item, 'Ogiltigt svar');
  assert.equal(error.current_item_status, 'unknown');
  assert.deepEqual(error.remaining_items, ['Mjölk']);
  assert.ok(error.error);
  assert.equal(tripRequests.length, 1);
});

test('reports trip authorization and list errors for bulk additions', async () => {
  const args = { trip_id: 11, list_id: 22, items: ['Kaffe', 'Mjölk'] };
  const forbidden = await callTool('kvitt_pat_test', 'add_trip_list_items', args);
  assert.equal(forbidden.isError, true);
  assert.deepEqual(JSON.parse(forbidden.content[0].text), {
    added_items: [], current_item: 'Kaffe', current_item_status: 'unknown',
    remaining_items: ['Mjölk'], error: 'Saknar resebehörighet.',
  });
  assert.equal(tripRequests.length, 0);
  const missing = await callTool('kvitt_pat_trip', 'add_trip_list_items', { ...args, list_id: 99 });
  assert.equal(missing.isError, true);
  assert.equal(JSON.parse(missing.content[0].text).error, 'Listan hittades inte.');
  assert.equal(tripRequests.length, 1);
});

test('resolves a Google Maps link and adds a place with the caller token', async () => {
  const url = 'https://maps.app.goo.gl/example';
  const resolved = await callTool('kvitt_oat_trip', 'resolve_place', { trip_id: 11, input: url });
  assert.deepEqual(JSON.parse(resolved.content[0].text), { lat: 59.1, lng: 18.2, name: 'Plats', url });
  const place = await callTool('kvitt_oat_trip', 'add_place', {
    trip_id: 11, name: 'Plats', lat: 59.1, lng: 18.2, url,
  });
  assert.equal(JSON.parse(place.content[0].text).name, 'Plats');
  assert.deepEqual(tripRequests.map(({ method, path, authorization }) => ({ method, path, authorization })), [
    { method: 'POST', path: '/api/trips/11/places/resolve', authorization: 'Bearer kvitt_oat_trip' },
    { method: 'POST', path: '/api/trips/11/places', authorization: 'Bearer kvitt_oat_trip' },
  ]);
  assert.deepEqual(tripRequests[0].body, { input: url });
});

test('rate limits each client behind the proxy separately', async () => {
  const remaining = async (forwardedFor) => {
    const response = await fetch(`${mcpUrl}/mcp`, { method: 'POST', headers: { 'X-Forwarded-For': forwardedFor } });
    return Number(response.headers.get('ratelimit').match(/remaining=(\d+)/u)[1]);
  };

  const first = await remaining('198.51.100.10');
  assert.equal(await remaining('198.51.100.10'), first - 1);
  assert.equal(await remaining('198.51.100.11'), first);
  // A client cannot pick its own key: only the address added by the trusted proxy counts.
  assert.equal(await remaining('192.0.2.66, 198.51.100.10'), first - 2);
});

test('serves protected resource metadata at both RFC 9728 paths', async () => {
  const pathMetadata = await fetch(`${mcpUrl}/.well-known/oauth-protected-resource/mcp`);
  const rootMetadata = await fetch(`${mcpUrl}/.well-known/oauth-protected-resource`);

  assert.equal(pathMetadata.status, 200);
  assert.deepEqual(await pathMetadata.json(), {
    resource: `${publicUrl}/mcp`,
    authorization_servers: [publicUrl],
    scopes_supported: ['groups:read', 'expenses:read', 'settlements:read', 'expenses:write', 'groups:write', 'trips:read', 'trips:write'],
    bearer_methods_supported: ['header'],
    resource_name: 'Kvitt',
  });
  assert.deepEqual(await rootMetadata.json(), await (await fetch(`${mcpUrl}/.well-known/oauth-protected-resource/mcp`)).json());
});

test('advertises title, website and icons in serverInfo', async () => {
  const response = await mcpRequest('kvitt_pat_test', {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'kvitt-mcp-test', version: '1.0.0' },
    },
  });
  assert.equal(response.status, 200);
  const { serverInfo } = (await responseJson(response)).result;

  assert.equal(serverInfo.name, 'kvitt');
  assert.equal(serverInfo.title, 'Kvitt');
  assert.equal(serverInfo.websiteUrl, publicUrl);
  assert.deepEqual(serverInfo.icons, [
    { src: `${publicUrl}/icon-192-v2.png`, mimeType: 'image/png', sizes: ['192x192'] },
    { src: `${publicUrl}/icon-512-v2.png`, mimeType: 'image/png', sizes: ['512x512'] },
  ]);
});

test('returns discovery challenges for missing and invalid tokens', async () => {
  const missing = await fetch(`${mcpUrl}/mcp`, { method: 'POST' });
  const missingChallenge = missing.headers.get('www-authenticate');
  assert.equal(missing.status, 401);
  assert.match(missingChallenge, /resource_metadata="https:\/\/kvitt\.example\/\.well-known\/oauth-protected-resource\/mcp"/u);
  assert.match(missingChallenge, /scope="groups:read expenses:read settlements:read expenses:write groups:write trips:read trips:write"/u);
  assert.doesNotMatch(missingChallenge, /error="invalid_token"/u);

  const invalid = await mcpRequest('kvitt_oat_invalid', { jsonrpc: '2.0', method: 'initialize' });
  assert.equal(invalid.status, 401);
  assert.match(invalid.headers.get('www-authenticate'), /error="invalid_token"/u);
});

test('keeps an OAuth session across refresh and forwards the current token', async () => {
  const sessionId = await initialize('kvitt_oat_first');

  const initialized = await mcpRequest('kvitt_oat_refreshed', {
    jsonrpc: '2.0',
    method: 'notifications/initialized',
  }, sessionId);
  assert.equal(initialized.status, 202);

  const toolCall = await mcpRequest('kvitt_oat_refreshed', {
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'list_groups', arguments: {} },
  }, sessionId);
  assert.equal(toolCall.status, 200);
  await toolCall.text();
  assert.equal(lastGroupsAuthorization, 'Bearer kvitt_oat_refreshed');
  assert.equal(validationCounts.get('kvitt_oat_refreshed'), 1);

  const otherGrant = await mcpRequest('kvitt_oat_other_grant', {
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/list',
  }, sessionId);
  assert.equal(otherGrant.status, 401);
  assert.match(otherGrant.headers.get('www-authenticate'), /error="invalid_token"/u);
});

test('preserves PAT authentication and caches its validation', async () => {
  const sessionId = await initialize('kvitt_pat_test');
  const toolList = await mcpRequest('kvitt_pat_test', {
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/list',
  }, sessionId);

  assert.equal(toolList.status, 200);
  await toolList.text();
  assert.equal(validationCounts.get('kvitt_pat_test'), 1);
});

test('create_expense uses the default group when group_id is omitted', async () => {
  groupsResponse = [
    { id: 1, name: 'First group', is_default: false },
    { id: 2, name: 'Default group', is_default: true },
  ];

  const result = await callTool('kvitt_pat_test', 'create_expense', {
    title: 'Lunch',
    amount: 120,
    paid_by_user_id: 7,
  });

  assert.equal(expenseRequests[0].groupId, '2');
  assert.equal(JSON.parse(result.content[0].text).group_name, 'Default group');
});

test('create_expense uses the authenticated user when paid_by_user_id is omitted', async () => {
  const result = await callTool('kvitt_pat_test', 'create_expense', {
    title: 'Lunch',
    amount: 120,
  });

  assert.equal(expenseRequests[0].body.paid_by_user_id, 7);
  assert.equal(JSON.parse(result.content[0].text).paid_by_user_id, 7);
});

test('create_expense forwards distance_mil when provided', async () => {
  const result = await callTool('kvitt_pat_test', 'create_expense', {
    title: 'Bil 15 mil',
    amount: 300,
    distance_mil: 15,
    category_id: 2,
  });

  assert.equal(expenseRequests[0].body.distance_mil, 15);
  assert.equal(JSON.parse(result.content[0].text).distance_mil, 15);
});

test('create_expense returns an error when no default group exists', async () => {
  groupsResponse = [{ id: 1, name: 'Archived group', is_default: false }];

  const result = await callTool('kvitt_pat_test', 'create_expense', {
    title: 'Lunch',
    amount: 120,
  });

  assert.equal(result.isError, true);
  assert.equal(result.content[0].text, 'Ingen standardgrupp hittades. Ange group_id (se list_groups).');
  assert.equal(expenseRequests.length, 0);
});

test('create_expense preserves an explicit group_id without listing groups', async () => {
  const result = await callTool('kvitt_pat_test', 'create_expense', {
    group_id: 9,
    title: 'Lunch',
    amount: 120,
    paid_by_user_id: 8,
  });

  assert.equal(groupsRequestCount, 0);
  assert.deepEqual(groupDetailRequests, ['9']);
  assert.equal(expenseRequests[0].groupId, '9');
  assert.equal(expenseRequests[0].body.paid_by_user_id, 8);
  assert.equal(JSON.parse(result.content[0].text).group_name, 'Group 9');
});

test('create_group posts the group to Kvitt', async () => {
  const result = await callTool('kvitt_pat_test', 'create_group', { name: 'Sundsvall v40' });

  assert.deepEqual(groupWriteRequests, [{ path: '/api/groups', body: { name: 'Sundsvall v40' } }]);
  assert.equal(JSON.parse(result.content[0].text).id, 11);
});

test('create_group forwards member names', async () => {
  await callTool('kvitt_pat_test', 'create_group', {
    name: 'Sundsvall v40',
    member_names: ['Patrik', 'Guest'],
  });

  assert.deepEqual(groupWriteRequests, [{
    path: '/api/groups',
    body: { name: 'Sundsvall v40', member_names: ['Patrik', 'Guest'] },
  }]);
});

test('search_users forwards the query to member-search', async () => {
  const result = await callTool('kvitt_pat_test', 'search_users', { group_id: 11, query: 'Petri' });

  assert.equal(groupWriteRequests[0].path, '/api/groups/11/member-search');
  assert.equal(groupWriteRequests[0].query.query, 'Petri');
  assert.deepEqual(JSON.parse(result.content[0].text), [{ id: 5, full_name: 'Petri' }]);
});

test('add_group_member adds an existing user to the group', async () => {
  await callTool('kvitt_pat_test', 'add_group_member', { group_id: 11, user_id: 5 });

  assert.deepEqual(groupWriteRequests, [{ path: '/api/groups/11/members', body: { user_id: 5 } }]);
});

test('add_placeholder_member adds a named placeholder to the group', async () => {
  const result = await callTool('kvitt_pat_test', 'add_placeholder_member', { group_id: 11, display_name: 'Mikael' });

  assert.deepEqual(groupWriteRequests, [{ path: '/api/groups/11/members/placeholder', body: { display_name: 'Mikael' } }]);
  assert.equal(JSON.parse(result.content[0].text).is_placeholder, 1);
});
