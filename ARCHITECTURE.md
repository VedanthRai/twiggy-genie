# Twiggy Genie

```mermaid
flowchart LR
 Browser --> Chat
 Chat --> Commerce
 Assistant --> MCP
 MCP --> Commerce
 REST --> Commerce
 Commerce --> Catalogue
 Commerce --> Accounts
```

Restaurants join dishes by restaurant_id. Only selected fields leave the catalogue. Descriptions never enter planning. ETA uses prep time plus approximate travel at 30 km/h to a city centroid because addresses are free text.

Each account stores a salted scrypt digest, session hashes, profile, cart, preview and order snapshots. A bearer token selects the account and authenticates the session. Local writes replace a JSON file atomically. PostgreSQL stores a JSONB row per account. A single process queues tool operations to prevent competing checkouts. Multiple replicas would require database transactions with row locks.

Genie calls the same execute function as the SDK. Deterministic parsing keeps inference free but limits paraphrase coverage. Cart mutations invalidate previews. The server stores a random confirmation for five minutes and consumes it on placement. Above ₹2,000 the first attempt records the warning and the next requires explicit approval. The caller is responsible for collecting human consent. Status advances every 30 seconds based on elapsed time. Cancellation ends at preparation.
