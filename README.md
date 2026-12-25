# Twiggy Genie

Order from 120 restaurants and 3,000 dishes in six cities. Genie shares its commerce functions with eight typed MCP tools. All orders and deliveries are simulated.

## Run locally

Use Node 20.20+ and npm. From the repository root run:

    npm ci
    npm test
    npm start

Open http://localhost:3000. Select **Try the Bengaluru demo** to get a fresh test account, or select **Create an account** to set an email, password, address, diet, allergies and budget. No shared passwords are needed. The demo resets with each new demo login.

Try “spicy under 300”, then “make it two” and “preview”. Check the price before replying “yes”. Try “track order”, “cancel order” and “my usual”. To remove the whole cart say “clear cart”. Genie asks before replacing a cart or substituting a dish. An accepted suggestion gets its own preview before checkout.

See [.env.example](.env.example). Set variables in the hosting environment or copy the example to .env and run node --env-file=.env server.cjs. PORT defaults to 3000. DATA_FILE defaults to users.json for local development. Set DATABASE_URL for PostgreSQL. Never commit the connection string, tokens or account files. For a future single-instance deployment use npm ci as the build command and npm start as the start command. Set the database URL before allowing signups. The deployment checklist is in [ARCHITECTURE.md](ARCHITECTURE.md).

## Connect a real MCP client

Create a unique test user. Replace the local base URL with the hosted origin when available.

    curl -X POST http://localhost:3000/api/eval/token -H "Content-Type: application/json" -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'

PowerShell equivalent:

    $profile = @{diet='veg'; allergens=@('peanut'); city='Bengaluru'; budget=500}
    $session = Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/eval/token -ContentType application/json -Body ($profile | ConvertTo-Json)

The response contains a token. In an MCP Inspector or SDK client, select Streamable HTTP and use http://localhost:3000/mcp with Authorization: Bearer TOKEN. In PowerShell the value is $session.token. For an existing user choose **MCP access → Copy token** in the shop. Sign out revokes that session. Never add a token to a URL. The Node SDK demonstration runs in [eval.cjs](eval.cjs).

| Tool | Example arguments and semantics |
| --- | --- |
| search_restaurants | {"veg":true,"max_price":300,"min_rating":3.5,"max_eta":30}. Also accepts cuisine, query, min_spice, max_spice, jain and exclude. |
| get_menu | {"restaurant_id":"R001"}. Accepts the same filters. Closed or inaccessible restaurants return an empty menu. |
| add_to_cart | {"dish_id":"D0001","quantity":1}. Positive counts increment, zero removes. Use replace_dish_id for absolute edits or replace_cart for a fresh cart. |
| view_cart | {} returns lines, total and budget. |
| preview_order | {} returns the current cart and a one-use confirmation_id valid for five minutes. |
| place_order | {"confirmation_id":"COPY_FROM_PREVIEW"}. Wait for explicit approval. Over ₹2,000 the first attempt returns a warning. Obtain fresh approval before repeating with confirm_high_value set to true. |
| track_order | {} selects the latest order. Optionally supply order_id. |
| cancel_order | {"order_id":"COPY_FROM_ORDER"} while placed or accepted. |

Authenticated POST /api/tools/{name} accepts the same tool arguments. GET /api/state returns the profile, cart and latest order. POST /api/chat accepts {"message":"spicy under 300"} and streams newline-delimited JSON. GET /api/events sends order changes over SSE. Update address and budget via the cart settings. A new profile is required to change diet or city.

## Feature status

- Signup, login, delivery profiles, restaurant search, menu filters, live cart and simulated checkout are implemented. ETA uses the delivery coordinates if entered, otherwise the city's restaurant centroid. Free-text addresses are delivery labels.
- Genie uses deterministic language rules with streamed replies and visible tool names. It supports quantity edits, swaps, clarification, first eligible past-order recall, order tracking and cancellation. Ask “suggest something” for a time-based cuisine pick.
- Supported extras include limited Hinglish (“do plate”, “haan”, “kam teekha”) and browser speech recognition and playback. Voice input fills the composer for review. Group ordering is outside this build.
- Free-form paraphrases, complex negation and dishes absent from the catalogue can require clarification. Allergen checks depend on the supplied dish labels. No inference provider, payment gateway or real courier is used.

## Evaluation

Run npm test or npm run eval. The harness starts a separate HTTP process on an ephemeral port using a disposable store. SDK checks exercise the actual /mcp transport. The sample scenarios enter through the same HTTP chat route as the browser. The average includes follow-up tool calls and excludes harness inspection calls. Artificial word pacing is disabled for timing.

| Metric | Local measurement |
| --- | ---: |
| Tasks passed | 37/40 (92.5%) |
| Detected constraint violations | 0 |
| Mean tool calls per scenario | 5.70 |
| Mean elapsed time per scenario | about 14 ms |
| Inference cost | $0 |

The 40 supplied prompts include repeated templates. Checks cover profile constraints, budget, premature placement, clarification, refusal, and selected quantity, dish, spice, time and cuisine requirements. When Genie proposes an alternative the harness accepts it before checking the preview. A confirmed alternative can earn credit. This measures a scripted conversation with partial semantic checks. The 15 private tasks have not been run.

**Failures.** Intent 5 requests ten biryanis on ₹400, leaving ₹40 each. The budget blocks checkout before the high-value warning. Intents 20 and 34 have no eligible dessert within ₹150 in the user's city. All three count as misses. A separate test with a higher authorized budget exercises both approvals above ₹2,000.

**Regression example.** The original search treated a multi-portion request as a per-dish price limit and could miss the user's quantity. The parser now divides the available budget by the number of portions, searches for eligible dishes and asks permission for alternatives. The evaluator checks quantity and dish category for two-person chicken requests.

## AI usage log

Codex inspected the supplied dataset, wrote the commerce logic, MCP adapter, dialogue rules, UI, documentation and tests, and used the results to revise quantity handling, clarification, confirmation invalidation and fallback choices. Local checks included an official MCP SDK client, browser signup, profile editing, checkout, cancellation and over-budget edits. The seeded JSON files are the source of truth. No generated restaurant or dish records were added.
