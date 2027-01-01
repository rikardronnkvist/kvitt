# Kvitt MCP

Kvitt MCP körs som en separat Streamable HTTP-tjänst bakom samma host som Kvitt. Den publika endpointen är:

```text
https://kvitt.mydomain.se/mcp
```

OAuth-kompatibla klienter behöver bara connector-URL:en ovan. De upptäcker automatiskt Kvitts auktoriseringsserver, skickar användaren till inloggning och samtycke och använder därefter en OAuth access token (`kvitt_oat_…`).

Befintliga personliga API-token (`kvitt_pat_…`) stöds fortfarande för skript och avancerad klientkonfiguration. Båda token-typerna skickas som:

```http
Authorization: Bearer kvitt_pat_...
```

Servern validerar tokenen mot Kvitt och använder samma scope-regler som övriga API-anrop. MCP-containern ska inte konfigureras med en gemensam användartoken.

För lokal utveckling:

```sh
KVITT_BASE_URL=http://localhost:3000 \
KVITT_PUBLIC_URL=http://localhost:8080 \
MCP_RESOURCE_URL=http://localhost:8080/mcp \
PORT=3001 npm start
```

`MCP_RESOURCE_URL` är valfri och får standardvärdet `${KVITT_PUBLIC_URL}/mcp`.

Ange tillåtna browser-origins som en kommaseparerad miljövariabel i `MCP_ALLOWED_ORIGINS`. För server-till-server-klienter behövs normalt ingen Origin-header.

`TRUST_PROXY` anger vilka proxyadresser som servern litar på när den läser `X-Forwarded-For`, i samma format som för backend. Standardvärdet `loopback, linklocal, uniquelocal` passar när Traefik når tjänsten via ett internt nät.

Verktyg: `whoami`, `list_groups`, `get_group`, `search_users`, `create_group`, `add_group_member`, `add_placeholder_member`, `list_expense_categories`, `list_expenses`, `list_settlements`, `get_balances`, `create_expense`, `update_expense`, `delete_expense`, `list_trips`, `list_trip_lists`, `create_trip_list`, `add_trip_list_item`, `add_trip_list_items`, `list_places`, `resolve_place` och `add_place`. Belopp anges som hela valutaenheter; skrivverktygen för utgifter kräver `expenses:write` och gruppverktygen (`create_group`, `add_group_member`, `add_placeholder_member`) kräver `groups:write`.

Använd `list_trips` och `list_trip_lists` för att hitta rätt resa och lista. `create_trip_list` skapar en lista, `add_trip_list_item` lägger till en sak och `add_trip_list_items` lägger till flera saker i ordning. Listnamn och saker får vara högst 64 tecken. Om ett anrop för flera saker misslyckas avbryts det och svaret anger tillagda saker, saken vars utfall är okänt och saker som inte har försökt läggas till. Kontrollera listan innan ett nytt försök för att undvika dubbletter.

`list_places` visar sparade platser, `resolve_place` läser koordinater från en Google Maps-länk eller koordinattext, och `add_place` sparar platsen. Listor och platser kräver medlemskap i resan; för en bekräftad resa krävs även medlemskap i den kopplade gruppen. Läsverktygen kräver `trips:read`; listornas skrivverktyg, `resolve_place` och `add_place` kräver `trips:write`. Resebehörigheterna begärs som standard vid nya OAuth-anslutningar, men skrivbehörighet måste godkännas separat. Befintliga OAuth-anslutningar kan behöva godkännas på nytt och API-token behöver ha motsvarande scopes.

Om `group_id` utelämnas från `create_expense` används användarens senast använda grupp, och om `paid_by_user_id` utelämnas används den inloggade användaren.
