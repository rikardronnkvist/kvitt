# Changelog

## Unreleased

## 1.4.16 - 2027-01-01

### Fixed
- Rate limit each MCP client separately behind a reverse proxy, instead of counting all clients as one. Set `TRUST_PROXY` for the MCP service if the proxy is not on a private network.

### Security
- Stop logging the registration link at startup once an admin exists. Reset the link in the admin panel if others can read your old logs.

## 1.4.15 - 2027-01-01

### Added
- Help iPhone and iPad users when creating a passkey fails on the registration and recovery pages in Kvitt or on a Tripp invitation. iOS may open Microsoft Authenticator, which cannot save these passkeys, so the page explains how to use Passwords instead.
- Log the error name, host and browser when creating a passkey fails in the browser. Names, phone numbers and invitation links are not logged.

### Changed
- Keep the name on the Kvitt registration page, and the name and answers on a Tripp invitation, if the browser reloads the page before registration is complete.
- Update frontend and Tripp dependencies.

### Fixed
- Show a clear message in Swedish when the device already has a passkey for the account.

### Security
- Apply the login and registration rate limit regardless of letter case or a trailing slash in the URL. Such variants previously bypassed it.

## 1.4.14 - 2026-12-27

### Added
- Respond to trip date proposals on the invitation page before joining or registering.

### Changed
- Show date details and notes alongside invitation responses and make Devbox available on the registration page.

### Fixed
- Prevent new registrations from using a phone number already held by a registered user, with a prompt to log in instead.

## 1.4.13 - 2026-12-26

### Changed
- CI runs the tests for backend, frontend, Tripp and MCP, and builds the frontend and Tripp, on every push.
- Dependabot also updates the Tripp and MCP dependencies.
- Use the named `rateLimit` export from `express-rate-limit`, since the default export is deprecated.
- Show trip names in browser titles on trip and invitation pages.
- Improve trip invitation pages with Markdown descriptions and date options in a separate card.
- Update backend, frontend, Tripp and MCP dependencies.

### Fixed
- Help users open Tripp invitations in a regular browser when passkeys fail or an embedded browser is detected.

### Security
- Update `semver` in the backend to fix a ReDoS vulnerability (GHSA-rfgr-cjwv-66j6).
- Update `hono` in MCP to fix CVE-2026-150300, CVE-2026-150301 and CVE-2026-154431.

## 1.4.12 - 2026-12-15

### Added
- Administrators can edit users' phone numbers when phone support is enabled.

### Fixed
- Allow admins to generate passkey recovery links for registered users without passkeys, who confirm their saved details before registration.
- Recovery links and adding a passkey in Devbox create marked test passkeys without a WebAuthn prompt.

### Changed
- After login with a current-RP passkey, also remove passkeys whose RP ID is unknown.
- Sort the admin user list by the latest logged activity, with users without logged events last.
- Improve the admin user list layout, including on mobile devices.
- Refine trip list and overview actions; completed list items can be deleted without confirmation.

## 1.4.11 - 2026-12-15

### Added
- Create trip lists and add multiple list items through MCP.
- Use lists, places and weather in trip proposals, subject to participant interest.
- Choose a main destination and up to three weather forecast locations independently of their order.

### Changed
- Refine trip list selection, editing and navigation, and apply the group color to trip views.
- Disable weather navigation and hide the overview forecast for archived trips or linked groups.

## 1.4.10 - 2026-12-14

### Added
- Shared trip lists with manually sortable items and the name of the person who checked each item.
- MCP tools to find trips and lists, add list items, and resolve places from Google Maps links or coordinates.

### Changed
- Completed list items appear first; reactivated items appear last and can be dragged back to the outstanding list. List names and item text are limited to 64 characters.
- New MCP OAuth connections request trip scopes by default; trip write access requires separate consent.

### Fixed
- Harden Google Maps short-link resolution against server-side request forgery and unsafe DNS responses.

## 1.4.9 - 2026-12-14

### Added
- Shared Markdown trip notes and Markdown support for descriptions and place notes, including tables.
- Share saved places using the device's share sheet or copy their map link.

### Changed
- Refine the trip overview and weather presentation, including subdued historical weather.
- Harden validation of Google Maps short links before resolving redirects.

## 1.4.8 - 2026-12-14

### Fixed
- Prevent backend startup failures when removing place types from databases with legacy trip route triggers. Existing places and routes are preserved.

## 1.4.7 - 2026-12-14

### Added
- Show the ten latest linked Kvitt expenses and settlements in Tripp.
- Show three days of weather history and compare daily forecasts from Yr / MET Norway and Open-Meteo.
- Reorder trip places by drag and drop or keyboard; show today's forecast for the main destination on the overview.

### Changed
- After a successful login with a passkey on the current RP ID, remove the user's passkeys with known older RP IDs from Kvitt.
- Edit trip places inline. The first three places in the list determine which forecasts are shown.
- Remove place types from the Tripp API and database. Existing place type values are deleted when the backend starts.

## 1.4.6 - 2026-12-12

### Added
- Choose which trip places show weather forecasts, with the first three selected by default.
- Local sunrise and sunset for the first forecast day.

### Changed
- Group selected places within 1,000 metres and show a shared forecast.
- Redesign forecasts with local-time weather symbols for each part of the day.
- Remove the trip area field from Tripp views.
- Document `WEATHER_USER_AGENT` configuration.

### Fixed
- Show current forecasts independently of trip dates.

## 1.4.5 - 2026-12-12

### Added
- Places and weather forecasts for confirmed trips. Google Maps links and decimal coordinates can prefill a new place without using the Google Places API.
- Kvitt balances and group settings in Tripp, and editing trip descriptions in settings.
- Week-number calendars and a placeholder for the upcoming trip lists feature.

### Changed
- Adding a member to a linked Kvitt group also adds them to the confirmed trip; existing missing participants are backfilled at startup.
- Deleting an archived linked trip also deletes its Kvitt group and associated data, provided all member balances are zero.
- Trip response deadlines are no longer used. Participants marked not interested cannot vote on dates.
- Refined confirmed-trip navigation, linked group controls, profile icon picker and mobile invitation actions.
- Expired invitations and passkey recovery links are cleaned up at startup and hourly.

### Fixed
- Excluded participants who are not interested from unanswered trip counts.

## 1.4.4 - 2026-12-12

### Added
- Tripp About page with passkey information and links to Kvitt's app installation and MCP instructions.
- Branded links between Kvitt and Tripp in both app menus.
- Structured backend logging and admin activity-log entries for unhandled server errors, with request values redacted.
- Devbox signup without a WebAuthn prompt, using a clearly marked placeholder passkey and requiring a valid registration or invitation link.

### Changed
- Aligned login pages, QR dialogs and floating Devbox account pickers across both apps. Devbox starts collapsed and opens from the passkey login button.
- Trip proposals require a date; date voting is only offered when there are multiple date options.
- Confirmed trips use the trip name for their linked Kvitt group.
- Tripp invitation signup supports a name and optional phone number, and Devbox login before selecting interest.
- Simplified the Tripp overview and aligned its menu labels and icons with Kvitt.

### Fixed
- Admin user deletion no longer fails with "Too many parameter values were provided".
- Devbox account selection and hover styling are consistent across login and invitation flows.

## 1.4.3 - 2026-12-11

### Added
- 25 avatar icons (climbing and outdoors). Users without an uploaded profile picture get a random icon, shown in both Kvitt and Tripp. Existing users get one on startup, new users and placeholders when created.
- Random picks only use icons nobody else shows, until 90% of the icons are in use; then any icon can be picked.
- The profile has an icon picker and a "Slumpa ny" button; icons used by others are dimmed but can still be chosen.
- QR login and scanning in Tripp, including Kvitt invitations and QR login codes.
- Archive and restore trips from Tripp. Linked Kvitt groups follow the trip and can only be archived when all balances are zero. Archived trips can be deleted without deleting their linked groups or expense history.
- Runtime and build-time `VITE_TAGLINE` configuration for Tripp.

### Changed
- Trip names and URLs use slugs synchronized with linked Kvitt groups. Renaming a trip or group changes its URL and old Tripp links may stop working.
- Refreshed the Tripp trip overview, color themes, participant interest and date-voter display. Linked groups display the Tripp icon in Kvitt.
- Trip participants and group balance lists are sorted by name.

## 1.4.1 - 2026-12-10

### Changed
- Tripp uses its own brand icons and colours (aubergine, terracotta, gold and crème), with a matching dark mode.
- Kvitt and Tripp icons are kept in separate folders; Tripp's icons now ship with the Tripp container.

## 1.4.0 - 2026-12-10

### Added
- Tripp MVP, an optional trip planner (`TRIPP_ENABLED`, off by default): trip proposals with interest and date voting, invite links that also allow creating a Kvitt account, trip admins, and confirming a proposal into a Kvitt group with the chosen participants.
- Separate `tripp/` PWA container (`kvitt-tripp` image, Compose profile `tripp`) that talks to the Kvitt backend same-origin through nginx.
- `trips:read` and `trips:write` scopes now apply to the new `/api/trips` routes.

### Fixed
- Return to Kvitt after approving a QR login, including when scanning from the installed app.

## 1.3.19 - 2026-12-10

### Added
- Prepare app-specific push subscriptions, trip OAuth scopes and group membership checks without adding trip routes.

### Changed
- Separate public frontend, Tripp and CORS origins from WebAuthn origins, with strict startup validation.

## 1.3.18 - 2026-12-10

### Added
- Passkey domain migration: `PASSKEY_RP_ID` can now be changed (for example to a parent domain shared with other services) while previous RP IDs listed in the new `PASSKEY_LEGACY_RP_IDS` keep working for login. Login tries the new RP ID first and falls back to the old one, with an extra "log in with passkey from previous address" button. Users who only have old passkeys are asked to create a new one, old passkeys are marked in "My Passkeys", and the admin user list shows who is still pending. See "Changing the passkey domain" in the README.

### Changed
- Replaced the `qrcode` dependency with the dependency-free `uqr`.
- Omitted dev dependencies from the backend production image and added a backend `.dockerignore` so host `node_modules` stay out of the image.
- Overrode outdated transitive `nanoid` and `which` versions.
- Pinned third-party GitHub Actions to commit SHAs and added CodeQL scanning of the GitHub Actions workflows.

### Fixed
- Long numbers are no longer truncated when parsing mileage.
- Addressed SonarCloud findings.

### Updated
- Updated dependencies, including Vite, the Vite React plugin, Lucide icons, concurrently, and the SonarQube scan action.

## 1.3.17 - 2026-12-07

### Changed
- Replaced the MPL-2.0 licensed `web-push` dependency with a built-in Web Push sender (VAPID + aes128gcm) using Node's crypto module. Existing VAPID keys and push subscriptions keep working.
- Moved Tailwind CSS to frontend devDependencies since it is only used at build time.
- Made distance optional for car (Bil) expenses. Entering an amount no longer derives the distance or rewrites the title; entering a distance still calculates the amount.
- Existing group members who open an invite link are now redirected straight to the group.

### Updated
- Updated dependencies across the backend, frontend, and MCP packages, including Vite, React Router, Lucide icons, better-sqlite3, express-rate-limit, Vitest, and cross-spawn.

## 1.3.16 - 2026-11-18

### Fixed
- Aligned the highlighted current-user row in the group balance card on mobile so its bar and amount line up with the other members.

### Updated
- Updated dependencies across the backend and frontend, including Vite, the Vite React plugin, Lucide icons, React Easy Crop, better-sqlite3, express-rate-limit, dotenv, and concurrently.

## 1.3.15 - 2026-11-14

### Fixed
- Fixed backend startup with Web Push 4 by using its named exports.

## 1.3.14 - 2026-11-14

### Updated
- Updated dependencies across the backend, frontend, and MCP packages, including React, Vite, Express, Web Push, SimpleWebAuthn, and the Model Context Protocol SDK.

## 1.3.13 - 2026-10-19

### Fixed
- Detect unbranded iOS webviews when showing the external-browser notice, while excluding standalone apps and known regular browsers.
- Show link-copying help after failed or unsupported passkey authentication even when the embedded browser cannot be identified.

## 1.3.12 - 2026-10-19

### Added
- Warn users in known embedded browsers, including Messenger, and offer link copying with a manual fallback.

### Fixed
- Preserve group invitations in the URL through login and registration so they survive copying to an external browser.

### Changed
- Default mileage rate for the Bil category raised from 20 to 25 kr/mil to match Skatteverket's tax-free standard rate for private cars. Applies to new groups; existing groups keep their configured rate.

### Updated
- Updated dependencies, including Vite, Lucide React, react-easy-crop, dotenv, express-rate-limit, and the MCP SDK.

## 1.3.11 - 2026-10-06

### Added
- Link existing users to a group by name when creating it. Names without a unique match are added as claimable placeholders.

### Fixed
- Updated the frontend source-map dependency to fix source map handling.

### Updated
- Updated dependencies, including Vite, Vitest, dotenv, and Lucide React.

## 1.3.10 - 2026-10-02

### Added
- Added a debt Sankey chart and expense heatmaps to group statistics.

### Fixed
- Fixed the admin category description layout.

## 1.3.9 - 2026-10-02

### Added
- Added MCP tools for creating groups and adding members to groups.
