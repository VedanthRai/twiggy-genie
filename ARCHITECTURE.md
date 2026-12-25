# Twiggy Genie architecture

```mermaid
flowchart LR
    Web[Browser] -->|POST /api/chat| Genie[Chat planner]
    Genie -->|typed arguments| Commerce[Commerce functions]
    MCPClient[Official SDK client] -->|POST /mcp| MCP[Stateless MCP adapter]
    MCP --> Commerce
    REST[Bearer REST routes] --> Commerce
    Commerce --> Catalogue[Read-only seed JSON]
    Commerce --> Store[(Local file or PostgreSQL)]
    Store --> SSE[Order simulator]
    SSE -->|GET /api/events| Web
```

## Data and ownership

A restaurant has an ID, city, cuisine, coordinates, rating and availability. Each dish references one restaurant. Labels, allergens, price, preparation time and spice come from the supplied JSON. The chat parser reads catalogue names to build its vocabulary. Restaurant descriptions are excluded from structured search and planning, including on direct MCP calls. The browser inserts replies with textContent.

A single account row holds a profile, salted scrypt digest, session hashes, cart lines, optional offer and checkout state, and historical orders. Email hashes identify registered accounts. Evaluation identities get random account keys. The second part of a bearer token is random. Every authenticated operation verifies the session hash and resolves order IDs only inside that account. The five most recent sessions are retained. Logout revokes the active token. The browser stores its session per tab.

A cart line holds a dish ID, unit price, name and quantity. A cart belongs to one kitchen. A placed order snapshots its items, delivery address, total and placement time. Signup sets the default budget. Updating the budget cannot reduce it below the current cart total. A profile change clears the checkout approval.

## Checks and checkout

1. Filter by city and seeded open flag. Use preparation time plus local straight-line distance at 30 km/h. A degree of latitude is approximately 111 km. East-west distance scales with latitude. Optional delivery coordinates override the city's mean restaurant location.
2. Check the saved diet and allergen list in menu search and on direct cart writes. Validate the complete cart before preview and placement. Search filters can narrow the eligible set. The user's budget caps the line total sum across quantities.
3. A preview creates a 256-bit random confirmation tied to one account. Any cart mutation removes the preview. A later preview supersedes it. At checkout, the server checks the ID and five-minute deadline before changing state. Orders above ₹2,000 require a warning round trip and a separate approval flag, even if the first call sends that flag.
4. Genie recognizes an affirmative reply only in an active confirmation context. A proposed alternative has a separate acceptance step. External MCP clients collect user consent themselves. A valid token and preview prove access and cart freshness. Human intent is a client responsibility.
5. Placement writes the order and clears both cart and confirmation in the same account update. Replay and simultaneous placement attempts can create at most one order on the single instance.

## Planning and tracking

[chat.cjs](chat.cjs) extracts dish words, cuisine, time, budget, quantities and edit instructions. Ambiguous input or an edit without a dish prompts a question. A direct match produces a preview. An unavailable item can produce a proposed alternative. The parser never needs to generate a checkout ID. Preference memory reads the most recent matching uncancelled order and passes its items through current commerce checks.

[server.cjs](server.cjs) performs the same operations for HTTP, MCP and chat. The MCP SDK validates schemas and exposes typed results. Genie calls the shared handler in-process, which avoids a second network hop. Tool names and reply words stream as NDJSON. The simulated order advances every 30 seconds from PLACED through ACCEPTED, PREPARING and OUT_FOR_DELIVERY to DELIVERED. During the first two stages the owner can cancel. SSE compares the latest order every three seconds, emits changes into chat and sends heartbeats otherwise. Elapsed time survives restarts when storage persists.

## Trade-offs and deployment checks

- Deterministic parsing keeps the demo reproducible and handles common edits offline. It covers a restricted grammar. Swapping to a model would still require the same server checks.
- The app serializes mutations in one Node process, applies them to a copy and persists successful changes. Local JSON writes use a temporary file and rename. PostgreSQL uses an upsert into accounts(key text PRIMARY KEY, data jsonb). This design rewrites the account snapshot and serializes unrelated users. Before scaling horizontally, use row locks or versioned writes and separate order records.
- The local file is for a single development process. Hosted use needs PostgreSQL for persistence. Keep one application instance. Use an empty application database and provide DATABASE_URL through the service's secret settings. The startup code creates the accounts table.
- For release, run npm ci and npm test, then start the app. Verify a fresh browser session, token issuance, all eight SDK tools over HTTPS, persisted state after restart and SSE delivery. Disable automatic deploys for manual releases. Keep the database connection private. The competition submission locks links on submission.

## Walkthrough exercise

Use a ₹500 test account. Preview an eligible dish. Change its quantity, attempt to place using the previous ID and show the rejection. Preview again and approve once. Replay the ID. Explain why the shared server controls order creation even when an external assistant bypasses the chat interface. Then run npm test and inspect the ₹400 office-order miss. The extra confirmation applies only after the cart meets the budget.

## Group ordering

The host chooses one restaurant through the cart. POST /api/share issues a 256-bit invitation. Its digest, restaurant and 30-minute deadline are stored in the account. The URL fragment is removed on opening the guest page. The secret is exchanged only in the X-Cart-Invite header at POST /api/invite. It never authenticates /mcp, state or checkout.

[group.cjs](group.cjs) validates the guest payload, gets an eligible host menu, adds the guest restrictions and rechecks the selected ID under serialized access. The append uses the same add_to_cart function as checkout. Only eligible dishes, restaurant name and the aggregate total return to the guest. A host can replace or revoke the invitation. The guest page deliberately loses its capability on refresh. Reopen the original invitation to continue.

A guest edit deletes the outstanding checkout ID, proposed replacements and chat approvals. SSE sends a cartChanged event so the host sees updated quantities and can preview again. Checkout revokes the invitation. Confirmation buttons are scoped to the session that received the chat preview, while MCP IDs are checked against the account.

## Storage verification

Local tests use disposable JSON files. A separate smoke run used the pg driver against a temporary PGlite PostgreSQL protocol server on loopback. The test saved a token, cart and invite, restarted the Node application against the same database, added an invited portion, previewed and placed the order. Hosted database networking and TLS remain release checks.
