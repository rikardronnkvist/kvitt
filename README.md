# Kvitt

Kvitt is a self-hosted bill-splitting web application for small groups, trips, households, and shared projects.

### Features
- User registration and login with JWT authentication
- Group creation and membership management
- Expense tracking with equal or manual splits
- Balance calculation with settlement support
- Environment-driven phone/Swish settings with configurable phone number format
- Docker-based self-hosted deployment
- Optional trip planner, Tripp: trip proposals with interest and date voting that become a Kvitt group once confirmed

### Quick start with Docker Compose
```bash
cp .env.example .env
# Edit JWT_SECRET before exposing the app
docker compose up --build
```

The frontend is available on `http://localhost:8080` by default and proxies API calls to the backend.

### Error logs
Unhandled server errors (HTTP 5xx) are logged in the backend container and in **Admin → Activity log** as `request.failed` (filter: **Serverfel**). Details include the HTTP method, route template, status and error message. Request bodies, headers, query strings and route parameter values are not recorded. If the activity log cannot be written, the failure is still reported in the backend container log.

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
- Pass the deployed release tag into the backend as `RELEASE_ID` so the admin page shows the exact running release.
- The root `package.json` is workspace metadata and does not currently drive the admin status card.

### Environment variables
| Variable | Container | Default | Description |
| --- | --- | --- | --- |
| `JWT_SECRET` | `backend` | `changeme-use-a-strong-secret` | Secret used to sign and verify JWT tokens. Change this in production. |
| `SESSION_SECRET` | `backend` | _(optional)_ | Optional alias for `JWT_SECRET` used by auth modules. |
| `PORT` | `backend` | `3000` | Backend HTTP port inside the backend container or during local backend development. |
| `FRONTEND_PORT` | Compose (host) | `8080` | Host port mapped to the frontend container. |
| `DB_PATH` | `backend` | `/app/data/kvitt.db` | SQLite database path used by the backend. |
| `TRUST_PROXY` | `backend` | `loopback, linklocal, uniquelocal` | Comma-separated Express proxy IPs/subnets trusted while resolving forwarding headers. The default supports the internal Traefik → nginx → backend path and direct local requests. Keep the backend private and, where possible, replace the defaults with the exact nginx and Traefik network CIDRs/addresses; never use a numeric hop count or `true`. |
| `OAUTH_CIMD_ALLOW_PRIVATE` | `backend` | `false` | Allows CIMD metadata on private IPs only when exactly `true`. Leave disabled in production; this is intended only for isolated local development. DNS results are still pinned for the outbound request. |
| `PASSKEY_RP_ID` | `backend` | `localhost` | WebAuthn relying party ID. Use your domain in production. |
| `PASSKEY_RP_NAME` | `backend` | `Kvitt` | Displayed relying party name for passkey prompts. |
| `PASSKEY_LEGACY_RP_IDS` | `backend` | _(empty)_ | Previous RP ID(s), comma-separated, that are still accepted for login while users migrate to a new `PASSKEY_RP_ID`. See [Changing the passkey domain](#changing-the-passkey-domain-rp-id). |
| `PASSKEY_ORIGIN` | `backend` | `http://localhost:5173` | Allowed WebAuthn origin(s), comma-separated if needed. |
| `FRONTEND_PUBLIC_ORIGIN` | `backend` | First `PASSKEY_ORIGIN` | Kvitt public origin for account, invite, recovery and QR-login links, and the OAuth issuer fallback. |
| `TRIPP_ENABLED` | `backend` | `false` | Enables the Tripp API (`/api/trips`, `/api/trip-invites`). When off, the routes are not mounted and Kvitt behaves as before. |
| `TRIPP_PUBLIC_ORIGIN` | `backend` | _(none)_ | Tripp public origin, used for trip invite links and Tripp notification links. |
| `TRIPP_PORT` | Compose (host) | `8081` | Host port mapped to the optional `tripp` container. |
| `CORS_ALLOWED_ORIGINS` | `backend` | `PASSKEY_ORIGIN` | Comma-separated CORS allowlist; no wildcard or cross-origin credentials. |
| `KVITT_LANGUAGE` | `frontend` (runtime env) | `sv-se` | Active UI language served via runtime config. Current supported value is `sv-se`. |
| `VITE_LANGUAGE` | `frontend` (build env / local dev) | `sv-se` | Build-time fallback language used in local Vite development. |
| `VITE_TAGLINE` | `frontend` or `tripp` (build arg or runtime env) | Kvitt: `Dela kostnader, bli kvitt`; Tripp: `Dela resor, via tripp` | Tagline shown on the login page and in the app header. Runtime configuration takes precedence over the build value. |
| `TRIPP_TAGLINE` | Compose (host) | _(empty)_ | Passed as `VITE_TAGLINE` to the Tripp container; leave empty to use its build value or default. |
| `KVITT_PHONE_ENABLED` | `backend` and `frontend` runtime env | `true` | Enables or disables phone number collection and Swish suggestions. |
| `KVITT_PHONE_FORMAT` | `backend` and `frontend` runtime env | `swedish` | Phone display format. Supported values: `swedish`, `international`, `national`, `norwegian`. |
| `VITE_PAYMENT_LINK_CONFIG` | `frontend` (build env / local dev) | `{"base_link":"https://app.swish.nu/1/p/sw/","query_params":{"phone":"sw","amount":"amt","message":"msg"}}` | Payment deep-link config as JSON. Lets you change provider base URL and query parameter names while defaulting to Swish. |
| `VAPID_PUBLIC_KEY` | `backend` | _(none)_ | VAPID public key for Web Push notifications. Leave empty to disable push. |
| `VAPID_PRIVATE_KEY` | `backend` | _(none)_ | VAPID private key. Keep this secret. |
| `VAPID_CONTACT_EMAIL` | `backend` | `admin@mydomain.se` | Contact email sent in VAPID headers. Change to a real address in production. |

### Language configuration
Kvitt now loads UI strings from a language file:

- `frontend/src/i18n/sv-se.json`

Language resolution order is:

1. Frontend runtime config (`KVITT_LANGUAGE`, injected as `window.__kvittConfig.language`)
2. Build env (`VITE_LANGUAGE`)
3. Default fallback (`sv-se`)

Important:

- Users cannot change language in the UI.
- There is no client-side language selector or per-user language preference.
- If an unsupported language value is provided, Kvitt falls back to `sv-se`.

### Push notifications
Kvitt can send Web Push notifications to group members when a new expense is added. Push requires VAPID keys, which are generated once and stored in your environment.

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

- If `VAPID_PUBLIC_KEY` or `VAPID_PRIVATE_KEY` is empty, push notifications are silently disabled and the opt-in banner is not shown.
- Users must grant notification permission in the browser. On iOS the app must be added to the home screen (PWA) first.
- Keys are permanent — regenerating them invalidates all existing subscriptions.

### Passkey setup notes (local vs production)
- **Local development**: use `PASSKEY_RP_ID=localhost` and `PASSKEY_ORIGIN=http://localhost:5173`.
- **Production**: set `PASSKEY_RP_ID` to your real domain and `PASSKEY_ORIGIN` to your HTTPS app origin (for example `https://kvitt.mydomain.se`).
- WebAuthn verification will fail if RP ID or origin does not match the browser context.
- The RP ID must be the origin's host or a parent domain of it. `PASSKEY_RP_ID=mydomain.se` works for the origin `https://kvitt.mydomain.se` and lets the same passkey be shared by other services under `mydomain.se`.

### Tripp (optional trip planner)

Tripp is a separate PWA in [`tripp/`](tripp/) built as its own container (`kvitt-tripp`). It uses the same Kvitt backend, database, accounts and passkeys. Kvitt runs exactly as before without it: the backend only mounts the Tripp API when `TRIPP_ENABLED=true`, and the `tripp` Compose service is behind the `tripp` profile.

Flow in the current MVP:

1. Anyone logged in creates a **trip proposal** with at least one date option and becomes its admin.
2. The admin shares an invite link (`TRIPP_PUBLIC_ORIGIN/join/<token>`). Invitees select their interest and log in with their Kvitt passkey or create a Kvitt account. When there are multiple date options, participants can answer each one (Passar / Kanske / Passar inte). The selected interest is saved when they join. The trip creator is always interested.
3. An admin **confirms** the trip: picks the dates and who is going. This creates one Kvitt group with the trip's name and those participants, which is where expenses are shared. Only archived trips can be deleted; deleting a trip leaves any linked Kvitt group and its expenses and settlements archived.

Trip admins can choose a proposal's color theme. On confirmation, the theme carries over to the Kvitt group; subsequent changes use the group's shared theme. Linked groups' colors are managed in Tripp unless the group is archived. Open views refresh on return to the tab and periodically while visible.

Kvitt's group cards use the same theme tinting as Tripp's trip cards: 18% theme color mixed with the app's solid surface, with 45% theme-colored borders. Archived cards remain gray.

Trip URLs use name-based slugs. Renaming a trip in Tripp updates its linked Kvitt group's name and slug. Kvitt's settings show the linked group's name and Tripp icon above the settings heading instead of the rename controls, and hide the color theme controls while keeping other group settings available. The mileage rate uses a compact input next to its save button, and the three create-invitation buttons have equal widths and are centered on mobile. A rename changes the URL, and old Tripp URLs may no longer work.

The trip overview shows confirmed trips first, followed by proposals and archived trips, with each category starting a new row and no section headings. Proposals carry a "Förslag" badge; archived cards use Kvitt's gray archive styling and an "Arkiverad" badge. Confirmed trips have no status badge.

Trip admins can archive or reactivate trips in Tripp. For a linked group, the admin must also be the group creator, and archiving requires every group member's balance to be zero. Archiving or reactivating a trip also updates its linked group. Archived trips are read-only and appear in a separate list; proposal invitations are suspended until reactivation or expiry. Linked groups cannot be archived from Kvitt, including its admin interface; reactivating one there also reactivates its trip.

Trip tables are always created by the migrations, so enabling Tripp later needs no extra step. Only real (non-placeholder) users can take part. API tokens and OAuth clients need `trips:read` for `GET /api/trips…` and `trips:write` for changes; accepting an invite requires an interactive session.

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

Tripp's menu links to profile, passkey and app management in Kvitt using `FRONTEND_PUBLIC_ORIGIN` (or its documented fallback). If necessary, users sign in to Kvitt before the selected view opens.

Both hamburger menus use the same sizing, typography and spacing. Their sticky headers have transparent backgrounds and the same backdrop blur when content scrolls underneath. Tripp also links administrators to Kvitt's `/admin` page; visibility is based on `/api/auth/me`, and Kvitt's backend still enforces admin authorization.

Each app menu links to the other app directly above its About item, using the public origins returned by `/api/settings`. Kvitt only shows the Tripp link when Tripp is enabled and its public origin is configured.

Both login pages use the same layout and floating, initially collapsed Devbox picker, with each app's own branding. Tripp's public `/about` page is linked from the login page and app menu. It follows Kvitt's information-page layout, explains trip planning and passkeys, and links to Kvitt's `/about` page for app installation and MCP instructions. The link uses `tripp.kvitt_public_origin` from `/api/settings`.

Tripp also supports QR login and scanning trip invitations, Kvitt group invitations and QR login links. QR login uses the shared backend: the displayed code links to Kvitt's passkey page, while codes scanned within Tripp can be confirmed there. The resulting session is stored only in Tripp on the waiting device. Camera scanning requires a secure browser context.

The Tripp mobile menu includes "Skanna QR-kod", using the same scanner as its login page, with camera scanning and manual link entry.

Tripp only offers passkeys whose RP ID is valid for its own host: the current `PASSKEY_RP_ID` and any legacy RP ID that is a parent domain of the Tripp host. When moving an existing installation to a shared parent-domain RP ID, users with older host-specific passkeys must first log in through Kvitt's original host and create a new passkey there, as described in [Changing the passkey domain](#changing-the-passkey-domain-rp-id). Until then they can only log in to Kvitt.

Push subscriptions belong to their PWA. Existing subscriptions and Kvitt expense and membership notifications remain Kvitt-only. Tripp does not send notifications yet.

#### Changing the passkey domain (RP ID)
A passkey is permanently bound to the RP ID it was created for and cannot be moved. To change it (for example from `kvitt.mydomain.se` to `mydomain.se`), users must create a new passkey, so the change is done in a migration period:

1. Deploy this version first without changing any environment variable. Existing passkeys are recorded with the current RP ID.
2. Set `PASSKEY_RP_ID=mydomain.se` and `PASSKEY_LEGACY_RP_IDS=kvitt.mydomain.se`. Keep `PASSKEY_ORIGIN` as it is (`https://kvitt.mydomain.se`); only the RP ID changes.
3. Users log in as usual. The login first asks for a passkey on the new RP ID and then falls back to the old one (there is also a "log in with passkey from previous address" button). After login, users who have no passkey on the new RP ID must create one before they can continue. The old passkeys are marked in **My Passkeys** and can be removed afterwards.
4. The admin user list marks users who are still waiting to create a new passkey. When nobody is pending, remove `PASSKEY_LEGACY_RP_IDS`.
5. A user who is locked out after step 4 can be helped with a recovery link from the admin panel, which registers a passkey on the new RP ID.

Moving to an unrelated domain (a different `PASSKEY_ORIGIN` host) additionally requires WebAuthn Related Origin Requests and is not covered by this migration.

### Registration access control
- New account registration requires an admin-managed invite URL (`/register?<token>`).
- Admins can view, rotate, and copy the active registration link in the admin panel.

### Phone numbers and Swish
- Phone numbers are controlled by `KVITT_PHONE_ENABLED` and are enabled by default.
- The display format is controlled by `KVITT_PHONE_FORMAT`.
- Supported formats are `swedish`, `international`, `national`, and `norwegian`.
- The same settings are used for profile phone input, registration phone input, and Swish suggestions.
- Set the same values in the backend environment and the frontend runtime environment if you want the frontend config to match immediately on load.
- Swish payment suggestions are hidden automatically when phone handling is disabled.

### Payment deep-link provider configuration
The settlement modal can generate payment links from a configurable provider mapping.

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

Devbox quick-login and registration are available in both Kvitt and Tripp when the backend is started with `npm run dev` (watch mode). Registration still requires a valid registration or invite link, but creates a clearly labelled placeholder instead of a real passkey. These test accounts can only use Devbox quick-login until a real passkey is added; do not use Devbox with production data.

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
    environment:
      VITE_TAGLINE: "#teambail on tour"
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
    environment:
      VITE_TAGLINE: "#teambail planning a tour"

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
