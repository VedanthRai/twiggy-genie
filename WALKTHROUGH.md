# Round 2 walkthrough

## Three lines for the project form

I built a food-ordering service for six cities with eight authenticated MCP tools and a streaming web assistant.
The server checks diet, allergens and budget, then requires a short-lived cart preview and an extra approval above ₹2,000.
Friends can add dishes through a shared link while the host reviews the total, confirms the order and follows delivery in chat.

## 20-minute rehearsal

### 0–4 minutes · Show the customer journey

1. Start the service with npm start. In a new browser session, choose the Bengaluru demo.
2. Ask “spicy under 300”. Open the trace to inspect the search, menu, add and preview steps. Compare the total with the right-hand panel.
3. Ask “make it two”. If it exceeds ₹300, explain that the chat cap applies to the whole order. Say “reset filters” to return to the saved ₹800, then “make it two”. Review and decline once. Show that a subsequent yes cannot place a declined preview.
4. Ask “preview”, check the names, quantities, restaurant, allergens, address and total. Say “yes”. Watch the status update, then say “my usual”. This rechecks the previous dishes against current eligibility. Checkout always needs a fresh approval.

### 4–8 minutes · Connect from outside the shop

Open [verify.cjs](verify.cjs) and run npm run verify -- http://localhost:3000. Explain the fresh evaluation identity, bearer header, SDK negotiation, typed discovery and structured response validation. Show the eight exact names in [server.cjs](server.cjs). Trace one request from registerTool to the account queue and commerce function.

The inspector first lists tools. This step matters because the client then checks the schema of each structured result. An early test called the menu tool directly and missed extra fields. The verification client reproduced the incompatibility. The schema now includes restaurant ID and prep time. The server validates results before committing the change.

### 8–12 minutes · Explain safety and replay

- Walk through safe, menu search, cart writes, preview and placement. The user account comes from the bearer session. Dish price, allergens and availability come from the catalogue. Untrusted descriptions never enter the planner.
- A caller can skip menu search and pass a dish ID directly. Show the direct allergy test and the server check inside add_to_cart.
- The server generates a random confirmation and associates it with the current account. A change invalidates that confirmation. Expiry is evaluated during placement. A successful write consumes it. Two simultaneous requests are serialized, so the second sees an empty cart.
- Above ₹2,000 the first placement returns a warning. The client needs another approval to send the second flag. An MCP client is responsible for asking the human. The server cannot authenticate a spoken “yes”.

### 12–15 minutes · Show two participants

Add a dish and create a group link. Open it in a separate private window and add one eligible dish. The guest receives the restaurant, menu and subtotal. The host receives the cart update over SSE. Try the previous approval. Show the fresh review requirement. End the invitation and retry the link.

For the bonus demo, try “do plate masala dosa chahiye”, “kam teekha” and “haan”. Use a browser with microphone support for speech input. Voice input is transcribed into the editable composer. Review before sending.

### 15–20 minutes · Explain the results

Run npm test. Distinguish the HTTP sample conversations from the separate SDK guardrail tests. The sample set includes repeated templates. The harness can accept a proposed substitute and checks selected semantic requirements. Discuss the three unfulfilled prompts in [README.md](README.md).

A useful failure to demonstrate is changing a ₹272 item to two portions after asking for a ₹300 cap. The earlier quantity edit enforced the stored budget alone. The new chat cap persists across edits, direct tools and guest contributions. The regression test verifies rejection, disarms the old approval and checks that explicitly resetting chat filters allows an affordable edit under the original profile.

Walk through the code in your own words. The next operational scaling change is replacing the single mutation queue with transactions that lock the affected account. The next language improvement is better handling of compound requests and negation.
