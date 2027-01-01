# Kvitt

Kvitt is a self-hosted bill-splitting web application for small groups, trips, households, and shared projects.

### Quick start with Docker Compose
```bash
cp .env.example .env
# Edit JWT_SECRET before exposing the app
docker compose up --build
```

The frontend is available on `http://localhost:8080` by default and proxies API calls to the backend.

### Error logs
Unhandled server errors (HTTP 5xx) are logged in the backend container and in **Admin → Activity log** as `request.failed` (filter: **Serverfel**). Details include the HTTP method, route template, status and error message. Request bodies, headers, query strings and route parameter values are not recorded. If the activity log cannot be written, the failure is still reported in the backend container log.

### Expired link cleanup
The backend removes expired Kvitt group invitations, Tripp invitations and passkey recovery links at startup and every hour, including when Tripp is disabled. Links with invalid expiry timestamps and used recovery links are also removed. Unexpired invitations are retained regardless of a trip's archive or confirmation status.

Cleanup runs in a database transaction. Removal counts and failures are logged in the backend container without logging link tokens. A failed run is retried at the next scheduled interval.

### Tripp API compatibility
The `response_deadline` field is no longer part of the Tripp API: it is ignored in create/update requests and omitted from trip and invitation responses. Existing SQLite databases can retain the unused nullable column; no destructive migration is required.

Trip invitation previews include date option IDs and notes. `POST /api/trip-invites/:token/accept` optionally accepts `date_votes`, an array of `{ "option_id": 1, "answer": "yes" }` objects, alongside an `interest` of `yes` or `maybe`. Answers can be `yes`, `maybe` or `no`; unspecified votes remain unchanged. As with trip voting, at least two date options are required. Setting interest to `no` removes existing date votes.

When phone numbers are enabled, new Passkey and Devbox registrations reject a phone number already held by a registered user, with a prompt to log in. Formatting differences and Swedish or Norwegian national prefixes are compared using the configured phone format. The check runs before Passkey enrollment and again when the account is created; empty numbers and placeholders do not block registration. This does not change existing accounts or prevent later profile edits from sharing a number. Anyone with a valid registration or invitation link can infer whether a number is registered; registration endpoints are rate-limited.

Trip descriptions support Markdown, up to 1,000 characters; an empty or whitespace-only string or `null` clears the description. Only the trip creator can edit a proposal's description; after confirmation, only the linked Kvitt group owner can edit it. Trip responses expose `can_edit_description` for this permission. Markdown in descriptions and notes supports GitHub-flavored tables; images are displayed as links rather than loaded automatically.

Trip participants can view and edit shared Markdown notes on the overview. `PUT /api/trips/:id/notes` accepts `notes` and `previous_notes` (each a string up to 10,000 characters or `null`); an empty `notes` string clears the notes. The previous value is required to detect concurrent edits, which are rejected with HTTP 409 without overwriting either editor's work. Archived trips and linked groups remain read-only. Trip responses include `notes` and `can_edit_notes`.

Trip proposals and confirmed trips have shared lists at `/api/trips/:id/lists`. `GET` returns lists with `id`, `name` and `items`; each item has `id`, `text`, `checked` and `checked_by` (an object with `id` and `full_name`, or `null`). `POST` creates a list with `name` (1–64 characters), and `PATCH` or `DELETE` on `/:listId` renames or removes it. `POST` on `/:listId/items` accepts `text` (1–64 characters); `PATCH` or `DELETE` on `/:listId/items/:itemId` edits or removes it. An item patch accepts `text` and/or boolean `checked`. Newly checked items appear first among completed items; reactivated items appear last among outstanding items. Trip participants can perform these actions; confirmed trips also require membership in the linked group. Checked items show who checked them; if that account is deleted, the item remains checked without identifying the deleted account. Lists and places remain available after confirmation and are read-only when the trip or linked group is archived. The lists view refreshes periodically while open.

Lists are returned in most-recently-changed order, including item changes and reordering. For lists created before activity tracking, the initial order uses the latest available list or item creation time; subsequent changes establish the actual order.

Items can be reordered within the checked and unchecked sections using drag and drop or the keyboard. `PUT /api/trips/:id/lists/:listId/items/order` accepts all item IDs in the desired order as `{ "item_ids": [...] }`; stale or incomplete orders are rejected with HTTP 409.

Changing or clearing `theme_color` through `PATCH /api/groups/:id` requires group ownership. Linked trip responses include `group.is_owner` for the caller and expose `can_update_theme` only for the group's owner; proposal themes remain editable by trip admins.

For trip proposals and confirmed trips, `POST /api/trips/:id/places/resolve` accepts `{ "input": "..." }` containing decimal coordinates or a Google Maps link and returns coordinates and, when available, a name and URL without saving a place. Short links are followed manually over HTTPS, with at most three redirects and a five-second timeout; page contents are never fetched. Connections use fixed Google short-link hosts and reject DNS responses containing non-public addresses; validated addresses are used directly for the connection. Network egress filtering should also block internal destinations, since public-looking addresses may be routed internally. Place notes support Markdown and are displayed in the places list. Saved places can be shared using the device's share sheet, or their Google Maps coordinates link can be copied when sharing is unavailable. The former place `kind` field is ignored in create/update requests and omitted from responses; its SQLite column and stored values are removed at startup.

The trip weather view shows the previous three days, today and the next three days by default, with a control to reveal the remaining available forecast. Daily forecasts from MET Norway (Yr) and [Open-Meteo](https://open-meteo.com/) are shown together for comparison. Open-Meteo selects weather models automatically, which may include MET Norway, so the forecasts are not necessarily independent. Historical data comes from Open-Meteo archived weather model data, not necessarily observations. The Open-Meteo free API is subject to its [non-commercial terms and rate limits](https://open-meteo.com/en/terms). The view uses the place's local time zone independently of trip dates and calculates sunrise and sunset for today. Each place has `show_weather` and `is_main` flags, editable with `PATCH /api/trips/:id/places/:placeId`. Up to three places can have `show_weather` enabled; attempting to enable a fourth returns HTTP 409. The first place added becomes the main destination, and the first three places added have forecasts enabled by default. A trip with places always has one main destination: selecting another replaces it, and deleting it promotes the first remaining place. Today's weather appears on the overview only if forecasts are enabled for the main destination. For existing trips, migration preserves saved `show_weather` choices, retaining the first three selected places if more than three were saved, and sets the first place as the main destination. Places can be reordered using drag and drop or the keyboard without changing these selections. Reordering uses `PUT /api/trips/:id/places/order` with all place IDs in the desired order; a stale or incomplete list is rejected with HTTP 409. Sunrise or sunset can be absent during polar day or night. Each day's night, morning, afternoon and evening symbol represents the available weather data nearest the middle of that six-hour period. Selected places within 1,000 metres are grouped transitively, and each group shares one forecast and time zone using the first place's coordinates. Geographic time zones are resolved locally; coordinates on a boundary may have more than one possible time zone, in which case the first is used. The two providers are cached separately by rounded coordinates; unavailable or stale data is indicated in the view.

### Linked trip membership
Adding a Kvitt group member also adds them to its confirmed Tripp trip, including group invitation joins and placeholders. SQLite's `sync_group_member_to_trip` trigger makes the two inserts atomic. New trip participants receive the `member` role, without assigning an interest response.

Backend startup backfills missing trip participants from linked groups, even when Tripp is disabled. Existing roles, interest responses and join timestamps are preserved. This synchronization covers additions only.

### Trip deletion
`DELETE /api/trips/:id` requires an archived trip and trip-admin permission. If the trip has a linked Kvitt group, the caller must also own that group and all member balances must be zero. The trip and group are deleted in one transaction; group memberships, invitations, expenses, expense splits and settlements are removed through SQLite foreign-key cascades. Deletion events remain in the activity log.

Trip detail responses include `group.balances` for callers who are members of the linked Kvitt group (`null` otherwise), and `can_archive` combines archive permission with the same rounded per-member balance calculation used by the archive endpoint. Every member balance must be zero; a zero sum alone does not permit archiving.

### Container image tags
The **Publish Container** GitHub Actions workflow publishes images to GHCR:

- A published release produces its release tag (for example `v1.4.2`) and `sha-<commit>`. Non-prereleases also update `latest`.
- To build without a release, run **Actions → Publish Container → Run workflow** and select a branch or tag. Each image receives a `manual-<run_id>-<run_attempt>` tag; `latest` and release tags are not changed. Rerun all jobs to produce a complete set under a new attempt tag. The `production` environment's approval and deployment branch/tag restrictions still apply.

Image names:

- `ghcr.io/<owner>/<repo>-backend`
- `ghcr.io/<owner>/<repo>-frontend`
- `ghcr.io/<owner>/<repo>-mcp`
- `ghcr.io/<owner>/<repo>-tripp`

Use a `manual-<run_id>-<run_attempt>` tag for a manually built set of images and a release tag for release deployments.

### Version policy
Kvitt uses two related version identifiers:

- `Release`: the deploy tag or image tag currently running, for example `v1.1.0` or `main-482`. This should come from deployment metadata such as `RELEASE_ID`.
- `Version`: the package version stored in each deployable service's `package.json`.

Policy:

- Bump the backend, frontend, MCP and Tripp package versions together for every tagged release.
- Keep all deployable services on the same semantic version unless there is a clear reason to split them.
- Treat GitHub release tags such as `v1.1.0` as the source of truth for what is deployed.
- Pass the deployed release tag into the backend as `RELEASE_ID` to identify the running release.
- The root `package.json` is workspace metadata, not a deployable service.

### Environment variables
| Variable | Container | Default | Description |
| --- | --- | --- | --- |
| `JWT_SECRET` | `backend` | `changeme-use-a-strong-secret` | Secret used to sign and verify JWT tokens. Change this in production. |
| `SESSION_SECRET` | `backend` | _(optional)_ | Optional alias for `JWT_SECRET` used by auth modules. |
| `PORT` | `backend` | `3000` | Backend HTTP port inside the backend container or during local backend development. |
| `FRONTEND_PORT` | Compose (host) | `8080` | Host port mapped to the frontend container. |
| `DB_PATH` | `backend` | `/app/data/kvitt.db` | SQLite database path used by the backend. |
| `TRUST_PROXY` | `backend`, `mcp` | `loopback, linklocal, uniquelocal` | Comma-separated Express proxy IPs/subnets trusted while resolving forwarding headers. The default supports the internal Traefik → nginx → backend path and direct local requests. Keep the backend private and, where possible, replace the defaults with the exact nginx and Traefik network CIDRs/addresses; never use a numeric hop count or `true`. |
| `OAUTH_CIMD_ALLOW_PRIVATE` | `backend` | `false` | Allows CIMD metadata on private IPs only when exactly `true`. Leave disabled in production; this is intended only for isolated local development. DNS results are still pinned for the outbound request. |
| `PASSKEY_RP_ID` | `backend` | `localhost` | WebAuthn relying party ID. Use your domain in production. |
| `PASSKEY_RP_NAME` | `backend` | `Kvitt` | Displayed relying party name for passkey prompts. |
| `PASSKEY_LEGACY_RP_IDS` | `backend` | _(empty)_ | Previous RP ID(s), comma-separated, that are still accepted for login while users migrate to a new `PASSKEY_RP_ID`. See [Changing the passkey domain](#changing-the-passkey-domain-rp-id). |
| `PASSKEY_ORIGIN` | `backend` | `http://localhost:5173` | Allowed WebAuthn origin(s), comma-separated if needed. |
| `FRONTEND_PUBLIC_ORIGIN` | `backend` | First `PASSKEY_ORIGIN` | Kvitt public origin for account, invite, recovery and QR-login links, and the OAuth issuer fallback. |
| `TRIPP_ENABLED` | `backend` | `false` | Enables the Tripp API (`/api/trips`, `/api/trip-invites`). When off, the routes are not mounted and Kvitt behaves as before. |
| `TRIPP_PUBLIC_ORIGIN` | `backend` | _(none)_ | Tripp public origin, used for trip invite links and Tripp notification links. |
| `TRIPP_PORT` | Compose (host) | `8081` | Host port mapped to the optional `tripp` container. |
| `WEATHER_USER_AGENT` | `backend` | _(empty)_ | Identifying User-Agent for MET Norway Locationforecast requests. Required for fresh MET Norway forecasts; without it, cached MET Norway forecasts or Open-Meteo data can still be returned. |
| `CORS_ALLOWED_ORIGINS` | `backend` | `PASSKEY_ORIGIN` | Comma-separated CORS allowlist; no wildcard or cross-origin credentials. |
| `KVITT_LANGUAGE` | `frontend` (runtime env) | `sv-se` | Active UI language served via runtime config. Current supported value is `sv-se`. |
| `VITE_LANGUAGE` | `frontend` (build env / local dev) | `sv-se` | Build-time fallback language used in local Vite development. |
| `VITE_TAGLINE` | `frontend` or `tripp` (build arg or runtime env) | Kvitt: `Dela kostnader, bli kvitt`; Tripp: `Dela resor, via tripp` | Optional tagline configuration. Runtime configuration takes precedence over the build value. |
| `TRIPP_TAGLINE` | Compose (host) | _(empty)_ | Passed as `VITE_TAGLINE` to the Tripp container; leave empty to use its build value or default. |
| `KVITT_PHONE_ENABLED` | `backend` and `frontend` runtime env | `true` | Enables or disables phone number collection and Swish suggestions. |
| `KVITT_PHONE_FORMAT` | `backend` and `frontend` runtime env | `swedish` | Phone display format. Supported values: `swedish`, `international`, `national`, `norwegian`. |
| `VITE_PAYMENT_LINK_CONFIG` | `frontend` (build env / local dev) | `{"base_link":"https://app.swish.nu/1/p/sw/","query_params":{"phone":"sw","amount":"amt","message":"msg"}}` | Payment deep-link config as JSON. Lets you change provider base URL and query parameter names while defaulting to Swish. |
| `VAPID_PUBLIC_KEY` | `backend` | _(none)_ | VAPID public key for Web Push notifications. Leave empty to disable push. |
| `VAPID_PRIVATE_KEY` | `backend` | _(none)_ | VAPID private key. Keep this secret. |
| `VAPID_CONTACT_EMAIL` | `backend` | `admin@mydomain.se` | Contact email sent in VAPID headers. Change to a real address in production. |

For Docker Compose, setting `WEATHER_USER_AGENT` in `.env` alone does not pass it to the backend container. Add an override, for example in `docker-compose.override.yml`:

```yaml
services:
  backend:
    environment:
      - WEATHER_USER_AGENT=${WEATHER_USER_AGENT}
```

Set `WEATHER_USER_AGENT` in `.env` to an identifier with contact information, for example `WEATHER_USER_AGENT="Kvitt/1.4.8 contact@example.com"`, replacing the email address with your own.

### Language configuration
Frontend translations are stored in:

- `frontend/src/i18n/sv-se.json`

Language resolution order is:

1. Frontend runtime config (`KVITT_LANGUAGE`, injected as `window.__kvittConfig.language`)
2. Build env (`VITE_LANGUAGE`)
3. Default fallback (`sv-se`)

If an unsupported language value is provided, Kvitt falls back to `sv-se`.

### Push notifications
Web Push requires VAPID keys, which are generated once and stored in your environment.

Generate a VAPID keypair:
```bash
node -e "const e=require('crypto').createECDH('prime256v1');e.generateKeys();console.log('VAPID_PUBLIC_KEY='+e.getPublicKey('base64url'));console.log('VAPID_PRIVATE_KEY='+e.getPrivateKey('base64url'))"
```

Copy the output into your `.env` (or Docker Compose environment):
```
VAPID_PUBLIC_KEY=<your public key>
VAPID_PRIVATE_KEY=<your private key>
VAPID_CONTACT_EMAIL=you@mydomain.se
```

- If `VAPID_PUBLIC_KEY` or `VAPID_PRIVATE_KEY` is empty, push notifications are disabled.
- Users must grant notification permission in the browser. On iOS the app must be added to the home screen (PWA) first.
- Keys are permanent — regenerating them invalidates all existing subscriptions.

### Passkey setup notes (local vs production)
- **Local development**: use `PASSKEY_RP_ID=localhost` and `PASSKEY_ORIGIN=http://localhost:5173`.
- **Production**: set `PASSKEY_RP_ID` to your real domain and `PASSKEY_ORIGIN` to your HTTPS app origin (for example `https://kvitt.mydomain.se`).
- WebAuthn verification will fail if RP ID or origin does not match the browser context.
- The RP ID must be the origin's host or a parent domain of it. `PASSKEY_RP_ID=mydomain.se` works for the origin `https://kvitt.mydomain.se` and lets the same passkey be shared by other services under `mydomain.se`.

### Tripp (optional trip planner)

Tripp is a separate PWA in [`tripp/`](tripp/) built as its own container (`kvitt-tripp`). It uses the same Kvitt backend, database, accounts and passkeys. Kvitt runs exactly as before without it: the backend only mounts the Tripp API when `TRIPP_ENABLED=true`, and the `tripp` Compose service is behind the `tripp` profile.

Trip tables are always created by the migrations, so enabling Tripp later needs no extra step. API tokens and OAuth clients need `trips:read` for `GET /api/trips…` and `trips:write` for changes; accepting an invite requires an interactive session.

The MCP tools `list_trips`, `list_trip_lists`, `create_trip_list`, `add_trip_list_item` and `add_trip_list_items` discover trips and shared lists, create lists and add items. `list_places`, `resolve_place` and `add_place` list, resolve and save trip places. New OAuth connections request trip scopes by default, with separate consent for trip write access; existing connections may require renewed consent.

For a shared backend and RP ID, an example production configuration is:

```env
TRIPP_ENABLED=true
PASSKEY_RP_ID=teambail.se
PASSKEY_ORIGIN=https://kvitt.teambail.se,https://tripp.teambail.se
FRONTEND_PUBLIC_ORIGIN=https://kvitt.teambail.se
TRIPP_PUBLIC_ORIGIN=https://tripp.teambail.se
CORS_ALLOWED_ORIGINS=https://kvitt.teambail.se,https://tripp.teambail.se
OAUTH_ISSUER=https://kvitt.teambail.se
```

Local Compose: `docker compose --profile tripp up --build` starts Tripp on `http://localhost:8081`; add `http://localhost:8081` to `PASSKEY_ORIGIN` and set `TRIPP_ENABLED=true`. For local development, the root `npm run dev` command starts Tripp on `http://localhost:5174` alongside Kvitt.

All origins must be HTTPS, without paths, trailing slashes, query strings, fragments or credentials. HTTP is allowed only for `localhost`, including local Docker development. Invalid origins stop the backend at startup. CORS defaults to the configured passkey origins rather than allowing all origins when `PASSKEY_ORIGIN` is absent; deployments relying on other cross-origin clients must configure `CORS_ALLOWED_ORIGINS`.

Tripp's nginx ([`tripp/nginx.conf`](tripp/nginx.conf)) proxies `/api/` and `/uploads/` to `backend:3000` with the same `Host`, `X-Real-IP`, `X-Forwarded-For` and `X-Forwarded-Proto` headers as [`frontend/nginx.conf`](frontend/nginx.conf), so the API is same-origin and needs no CORS. Configure `TRUST_PROXY` to cover the actual trusted proxy addresses in both frontend paths, including any TLS-terminating proxy; keep the backend private and do not trust arbitrary clients. Each PWA logs in separately and stores its Bearer token in its own origin's local storage; no shared cookies or SSO are used.

Tripp's QR login uses the shared backend. The resulting session is stored only in Tripp on the waiting device. Camera scanning requires a secure browser context.

Tripp only offers passkeys whose RP ID is valid for its own host: the current `PASSKEY_RP_ID` and any legacy RP ID that is a parent domain of the Tripp host. When moving an existing installation to a shared parent-domain RP ID, users with older host-specific passkeys must first log in through Kvitt's original host and create a new passkey there, as described in [Changing the passkey domain](#changing-the-passkey-domain-rp-id). Until then they can only log in to Kvitt.

Push subscriptions belong to their PWA. Existing subscriptions and Kvitt expense and membership notifications remain Kvitt-only. Tripp does not send notifications yet.

#### Changing the passkey domain (RP ID)
A passkey is permanently bound to the RP ID it was created for and cannot be moved. To change it (for example from `kvitt.mydomain.se` to `mydomain.se`), users must create a new passkey, so the change is done in a migration period:

1. Deploy this version first without changing any environment variable. Existing passkeys are recorded with the current RP ID.
2. Set `PASSKEY_RP_ID=mydomain.se` and `PASSKEY_LEGACY_RP_IDS=kvitt.mydomain.se`. Keep `PASSKEY_ORIGIN` as it is (`https://kvitt.mydomain.se`); only the RP ID changes.
3. Login first attempts a passkey on the new RP ID and then falls back to the old one. After login, users who have no passkey on the new RP ID must create one before they can continue. The next successful login with a passkey on the new RP ID removes that user's passkeys with older or unknown RP IDs from Kvitt. An unknown RP ID may also belong to a valid passkey on the new RP ID; it must be registered again if needed. This does not remove passkeys from a device or password manager.
4. Monitor migration progress in the admin panel. When no users are pending a new passkey, remove `PASSKEY_LEGACY_RP_IDS`.
5. A registered user who is locked out, including one with no remaining passkeys, can be helped with a recovery link from the admin panel, which registers a passkey on the new RP ID. Users without passkeys must confirm their saved name and, when enabled, phone number before registering; the phone number remains optional. Placeholder members must instead join through a group invitation.

Moving to an unrelated domain (a different `PASSKEY_ORIGIN` host) additionally requires WebAuthn Related Origin Requests and is not covered by this migration.

### Registration access control
- New account registration requires an admin-managed invite URL (`/register?<token>`).
- The active registration link is managed in the admin panel.
- On a new installation, the backend prints the link at startup until the first admin exists. It is not logged after that.

### Phone numbers and Swish
- Phone numbers are controlled by `KVITT_PHONE_ENABLED` and are enabled by default.
- Number formatting is controlled by `KVITT_PHONE_FORMAT`.
- Supported formats are `swedish`, `international`, `national`, and `norwegian`.
- Set the same values in the backend environment and the frontend runtime environment if you want the frontend config to match immediately on load.

### Payment deep-link provider configuration
Payment deep-links use a configurable provider mapping.

Set `VITE_PAYMENT_LINK_CONFIG` to a JSON object:

```bash
VITE_PAYMENT_LINK_CONFIG={"base_link":"https://app.swish.nu/1/p/sw/","query_params":{"phone":"sw","amount":"amt","message":"msg"}}
```

Fields:

- `base_link`: provider URL prefix
- `query_params.phone`: query parameter name for recipient phone
- `query_params.amount`: query parameter name for amount
- `query_params.message`: query parameter name for message text

If the variable is missing or invalid JSON, Kvitt falls back to the Swish default structure above.

### Database backup
The SQLite database is stored in the named Docker volume `kvitt_data`.

Create a backup:
```bash
docker run --rm -v kvitt_kvitt_data:/data -v "$PWD":/backup alpine \
  sh -c 'cp /data/kvitt.db /backup/kvitt-backup.db'
```

Restore a backup:
```bash
docker run --rm -v kvitt_kvitt_data:/data -v "$PWD":/backup alpine \
  sh -c 'cp /backup/kvitt-backup.db /data/kvitt.db'
```

Adjust the volume name if your Compose project name differs.

### Development setup
Run the backend, Kvitt frontend and Tripp together from the project root:
```bash
npm install
npm run install:all
npm run dev
```

The backend starts on `http://localhost:3000`, Kvitt on `http://localhost:5173`, and Tripp on `http://localhost:5174`. Both Vite servers proxy `/api` requests to the backend. The Vite servers require these ports to be available.

The root development command enables the Tripp API by default, sets its public origin to `http://localhost:5174` when not configured, and adds that origin to `PASSKEY_ORIGIN` for local passkey login. Explicit `TRIPP_ENABLED` and `TRIPP_PUBLIC_ORIGIN` settings are respected; set `TRIPP_ENABLED=true` if it is explicitly disabled in `backend/.env`. These defaults do not apply to production or to the standalone backend command below.

Devbox quick-login and registration are available in both Kvitt and Tripp when the backend is started with `npm run dev` (watch mode). Registration still requires a valid registration or invite link, but creates a placeholder credential instead of a real passkey. Recovery links and the add-passkey button in Devbox also create marked test passkeys without a WebAuthn prompt. These test accounts can only use Devbox quick-login until a real passkey is added; do not use Devbox with production data.

Alternatively, run each in a separate terminal:

Backend:
```bash
cd backend
npm install
npm run dev
```

Frontend:
```bash
cd frontend
npm install
npm run dev
```
### Docker Swarm deployment
Deployment in Docker Swarm using the ghcr.io-hosted containers, Gulster as a shared filesystem and Traefik for traffic routing.

```yaml
services:
  frontend:
    image: ghcr.io/rikardronnkvist/kvitt-frontend:latest
    deploy:
      replicas: 1
      labels:
        - "traefik.enable=true"
        - "traefik.http.routers.kvitt.rule=Host(`kvitt.mydomain.se`)"
        - "traefik.http.routers.kvitt.priority=10"
        - "traefik.http.routers.kvitt.entrypoints=websecure"
        - "traefik.http.routers.kvitt.tls=true"
        - "traefik.http.routers.kvitt.tls.certresolver=le"
        - "traefik.http.services.kvitt.loadbalancer.server.port=80"
    networks:
      - backend
      - traefik

  backend:
    image: ghcr.io/rikardronnkvist/kvitt-backend:latest
    volumes:
      - /mnt/gluster/kvitt:/app/data
    environment:
      JWT_SECRET: ABCyyyyyyyyyyyyyy987
      PASSKEY_RP_ID: kvitt.mydomain.se
      PASSKEY_RP_NAME: Kvitt
      PASSKEY_ORIGIN: https://kvitt.mydomain.se
      OAUTH_ISSUER: https://kvitt.mydomain.se
      MCP_RESOURCE_URL: https://kvitt.mydomain.se/mcp
      # Prefer the exact nginx/frontend and Traefik overlay CIDRs in production.
      TRUST_PROXY: "10.20.0.0/24, 10.30.0.0/24"
      DB_PATH: /app/data/kvitt.db
      VAPID_PUBLIC_KEY: ABCxxxxxxxxxxxxxx123
      VAPID_PRIVATE_KEY: ZXYxxxxxxxxxxxxxx987
      VAPID_CONTACT_EMAIL: someone@mydomain.se
    networks:
      - backend
    deploy:
      replicas: 1

  mcp:
    image: ghcr.io/rikardronnkvist/kvitt-mcp:latest
    environment:
      KVITT_BASE_URL: http://backend:3000
      KVITT_PUBLIC_URL: https://kvitt.mydomain.se
      MCP_RESOURCE_URL: https://kvitt.mydomain.se/mcp
      PORT: 3001
    networks:
      - backend
      - traefik
    deploy:
      replicas: 1
      labels:
        - "traefik.enable=true"
        - "traefik.docker.network=traefik"
        - "traefik.http.routers.kvitt-mcp.rule=Host(`kvitt.mydomain.se`) && (PathPrefix(`/mcp`) || PathPrefix(`/.well-known/oauth-protected-resource`))"
        - "traefik.http.routers.kvitt-mcp.priority=100"
        - "traefik.http.routers.kvitt-mcp.entrypoints=websecure"
        - "traefik.http.routers.kvitt-mcp.tls=true"
        - "traefik.http.routers.kvitt-mcp.tls.certresolver=le"
        - "traefik.http.services.kvitt-mcp.loadbalancer.server.port=3001"

  # Optional: Tripp trip planner. Also set TRIPP_ENABLED, TRIPP_PUBLIC_ORIGIN and add the Tripp origin to PASSKEY_ORIGIN on the backend.
  tripp:
    image: ghcr.io/rikardronnkvist/kvitt-tripp:latest
    deploy:
      replicas: 1
      labels:
        - "traefik.enable=true"
        - "traefik.http.routers.tripp.rule=Host(`tripp.mydomain.se`)"
        - "traefik.http.routers.tripp.entrypoints=websecure"
        - "traefik.http.routers.tripp.tls=true"
        - "traefik.http.routers.tripp.tls.certresolver=le"
        - "traefik.http.services.tripp.loadbalancer.server.port=80"
    networks:
      - backend
      - traefik

networks:
  traefik:
    external: true
  backend:
    driver: overlay
```

### Public MCP service with Traefik

The MCP server is deployed separately from the main application stack and exposed through Streamable HTTP on the existing Kvitt host:

```text
https://kvitt.mydomain.se/mcp
```

The Traefik MCP router sends `/mcp` and `/.well-known/oauth-protected-resource*` to the MCP service with higher priority than the frontend router. Set `MCP_HOST`, `KVITT_PUBLIC_URL`, and `MCP_RESOURCE_URL` during deployment when using another domain. The frontend nginx proxy uses `$proxy_add_x_forwarded_for`, so the backend receives `client, Traefik` before nginx's socket address; Traefik must retain its default secure forwarded-header handling (or configure `forwardedHeaders.trustedIPs` for the load balancers in front of it). Set backend `TRUST_PROXY` to only the nginx and Traefik internal addresses/ranges. The frontend proxy sends authorization-server metadata and `/oauth/token`, `/oauth/register`, and `/oauth/revoke` to the backend, while `/oauth/authorize` remains in the SPA. No additional DNS record is needed. The existing Swarm networks must be named `kvitt_backend` and `traefik` (adjust `docker-compose.mcp.yml` if the stack name differs).

After the MCP image has been published by the release workflow, deploy it with:

```bash
docker stack deploy -c docker-compose.mcp.yml kvitt-mcp
```

To select a specific image tag:

```bash
KVITT_MCP_IMAGE=ghcr.io/rikardronnkvist/kvitt-mcp:v1.2.2 \
  docker stack deploy -c docker-compose.mcp.yml kvitt-mcp
```

Traefik terminates TLS and forwards the MCP endpoint to port `3001`. OAuth-capable clients only need the connector URL and discover Kvitt's login and consent flow automatically. Existing personal `kvitt_pat_` API tokens remain supported as Bearer tokens for scripts and advanced client configuration; the MCP container does not need a shared user token.
