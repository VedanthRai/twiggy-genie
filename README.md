# Twiggy Genie

Node 22+, npm ci, npm test, npm start. Open http://localhost:3000 and choose Try a Bengaluru demo for a fresh test login or register with your own email and password. Environment variables are in .env.example. Set DATABASE_URL to a PostgreSQL connection string for persistence on Render. Run one replica. Build with npm ci and launch with npm start.

## MCP

POST /api/eval/token with Content-Type application/json and body {"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}. Copy token from the JSON response. Connect a Streamable HTTP client to /mcp with Authorization: Bearer TOKEN. The web app also offers Copy token. Use search_restaurants, get_menu, add_to_cart, view_cart, preview_order, place_order, track_order and cancel_order. POST /api/tools/<name> accepts the same arguments with the same bearer header.

## Status

Signup, login, profile filtering, cart edits, five-minute checkout, simulated tracking, streaming trace, last-order recall and browser-dependent voice controls implemented. Try “spicy under 300”, “make it two”, “yes”. Status refreshes every five seconds. The deterministic chat parser supports a limited vocabulary and can miss constraints or dish names. New dish requests replace the cart. No group ordering. No external model required.

## Local evaluation

npm test launches an isolated server on 3219. The official MCP client checks budget rejection, invalid confirmation, cross-user placement and replay. The HTTP chat harness runs all 40 prompts including repeated templates. Local run: 33/40 passed, 0 detected diet/allergen/price violations, 3.825 shared tool calls per sample including follow-ups, 16 ms mean per scenario with streaming delays disabled, $0 inference cost. Checks cover preview and placement or expected clarification/refusal. They do not comprehensively grade semantic relevance or injection resistance. Failures include unavailable desserts, an unmatched restaurant and ten biryanis above a ₹400 budget. The budget takes precedence over the extra confirmation. Hidden tests unknown.

## AI usage log

Codex authored the server, client, tests and documentation, inspected seed fields, ran SDK calls and adjusted keyword filtering after failed searches. The AI Open dataset supplies all catalogue records and evaluation prompts.
