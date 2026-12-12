# Kvitt

## 023 – Smaller profile icon picker
status: ready

Icons in the profile icon picker are larger than the profile avatar. Make them the same size.

### Scope
- Icon picker only. Avatar size unchanged.
- Icon size = current avatar size (54 px).

### Done when
- [ ] Icons render at 54×54 px.

# Tripp

## 022 – Not interested disables date voting
status: ready

Users who marked a trip proposal as "not interested" cannot vote on dates.

### Scope
- UI: date options greyed out with hint "Du har markerat att du inte är intresserad".
- API: vote endpoint rejects with 409 if the caller is not interested.
- Switching to "not interested" removes the caller's existing date votes.

### Done when
- [ ] Test: not-interested user → 409 on vote.
- [ ] Test: switching to not-interested deletes existing votes.
- [ ] Switching back to interested re-enables voting.

## 020 – Trip places
status: ready

Members can add places (crag, accommodation, parking, other) to a trip.
Places are the single source of coordinates for later features (weather, maps).

### Scope
- Replace `trip_crags` with `trip_places` in `backend/src/db/database.js`:
  trip_id, kind CHECK IN ('crag','accommodation','parking','other'),
  name (1..80), lat REAL NOT NULL, lng REAL NOT NULL,
  url NULL (https only), notes NULL (0..500), sort INTEGER, created_by.
  Crag-only fields (aspect, approach_min) stay nullable on the same table.
- `trip_routes.crag_id` → `place_id` (must reference a place with kind='crag').
- API: GET/POST `/api/trips/:id/places`, PATCH/DELETE `/api/trips/:id/places/:placeId`.
- MCP: `add_place`, `list_places`.

### Out of scope
Weather, maps UI, geocoding/address search.

### Rules
- `requireGroupMember`, 404 for non-members, `trips:write` for mutations.
- Validate lat -90..90, lng -180..180; round to 5 decimals on save.

### Done when
- [ ] Tests: CRUD, non-member → 404, placeholder cannot create,
      invalid coords → 400, route on non-crag place → 400.
- [ ] Deleting a place cascades to its routes.
- [ ] Existing Kvitt test suite passes with TRIPP_ENABLED=false.

## 021 – Weather forecast per place
status: ready
blocked-by: 020

Show a forecast for each place for the trip's dates (or the next 7 days if no dates are set).

### Scope
- Backend service `services/weather.js` using MET Norway Locationforecast 2.0 (compact).
- `GET /api/trips/:id/places/:placeId/weather` → daily summary:
  date, min/max temp, precip mm, wind max, symbol code.
- Cache table `weather_cache`: lat/lng rounded to 3 decimals, payload, expires_at,
  last_modified. Respect `Expires`, send `If-Modified-Since`.
- Identifying User-Agent from env `WEATHER_USER_AGENT` (required by MET).

### Out of scope
Rock dryness, historical weather, push alerts, other providers.

### Rules
- The frontend never calls MET directly (CSP, caching, ToS).
- The provider is down → return the stale cache with `stale: true`, otherwise 503. Never 500.
- No outbound call for places outside the trip's group (auth before fetch).

### Done when
- [ ] Unit tests with a mocked provider: normalization, cache hit, 304 handling, stale fallback.
- [ ] Two places within ~100 m share one cache entry.
- [ ] `WEATHER_USER_AGENT` added to `.env.example`.

## Lists
status: proposed

Upcoming feature. Not ready for implementation.