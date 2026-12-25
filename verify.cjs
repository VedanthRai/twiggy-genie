// Read-only integration check apart from creation of a fresh evaluation account.
const assert = require('node:assert/strict')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const {
  StreamableHTTPClientTransport,
} = require('@modelcontextprotocol/sdk/client/streamableHttp.js')
async function verify() {
  const base = new URL(process.argv[2] || 'http://localhost:3000')
  assert(!base.username && !base.password && ['http:', 'https:'].includes(base.protocol))
  const url = (route) => new URL(route, base.origin)
  const signal = AbortSignal.timeout(90000)
  const page = await fetch(url('/'), { signal })
  assert.equal(page.status, 200, 'Landing page unavailable')
  assert((await page.text()).includes('id="demo"'))
  const result = await fetch(url('/api/eval/token'), {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ city: 'Bengaluru', diet: 'veg', allergens: ['peanut'], budget: 500 }),
  })
  assert.equal(result.status, 200, 'Unable to create an evaluation session')
  const { token } = await result.json()
  assert(token)
  const headers = { Authorization: 'Bearer ' + token }
  const client = new Client({ name: 'challenge-smoke', version: '1.0.0' })
  try {
    await client.connect(
      new StreamableHTTPClientTransport(url('/mcp'), { requestInit: { headers } }),
    )
    const { tools } = await client.listTools()
    assert.deepEqual(
      tools.map((t) => t.name).sort(),
      [
        'search_restaurants',
        'get_menu',
        'add_to_cart',
        'view_cart',
        'preview_order',
        'place_order',
        'track_order',
        'cancel_order',
      ].sort(),
    )
    assert(tools.every((t) => t.inputSchema && t.outputSchema))
    console.log('Eight MCP tools with input and output schemas')
    const invoke = async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args })
      if (r.isError) throw Error(name + ' failed')
      return r.structuredContent
    }
    const { restaurants } = await invoke('search_restaurants', { veg: true, max_price: 500 })
    const { dishes } = await invoke('get_menu', { restaurant_id: restaurants[0].id })
    assert(
      dishes.length &&
        dishes.every(
          (d) => d.veg_type === 'veg' && !d.allergens.includes('peanut') && d.price <= 500,
        ),
    )
    const choice = dishes[0]
    await invoke('add_to_cart', { dish_id: choice.id })
    const cart = await invoke('view_cart')
    assert.equal(cart.total, choice.price)
    const preview = await invoke('preview_order')
    assert(preview.confirmation_id && preview.total === cart.total)
    const state = await (await fetch(url('/api/state'), { headers })).json()
    assert.equal(state.order, null)
    console.log('Authenticated search, menu, cart and preview passed on', base.origin)
  } finally {
    await client.close()
    await fetch(url('/api/logout'), { method: 'POST', headers })
  }
}
verify().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
