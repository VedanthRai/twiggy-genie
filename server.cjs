const express = require('express')
const { z } = require('zod')
const crypto = require('node:crypto')
const derive = require('node:util').promisify(crypto.scrypt)
const fs = require('node:fs')
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js')
const {
  StreamableHTTPServerTransport,
} = require('@modelcontextprotocol/sdk/server/streamableHttp.js')
const restaurants = require('./twiggy_genie_v1/restaurants.json')
const dishes = require('./twiggy_genie_v1/dishes.json')
const app = express()
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  })
  next()
})
if (process.env.RENDER) app.set('trust proxy', 1)
app.disable('x-powered-by')
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})
app.use((req, res, next) => {
  const origin = req.get('origin')
  if (origin && !['http://' + req.get('host'), 'https://' + req.get('host')].includes(origin))
    return res.status(403).json({ error: 'Origin not allowed' })
  next()
})
app.use(express.json({ limit: '16kb' }))
app.use(express.static('public'))
const pool =
  process.env.DATABASE_URL &&
  new (require('pg').Pool)({ connectionString: process.env.DATABASE_URL })
const id = () => crypto.randomBytes(32).toString('hex')
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex')
app.use('/api/eval', require('express-rate-limit').rateLimit({ limit: 120, windowMs: 60000 }))
const file = process.env.DATA_FILE || 'users.json'
const users = !pool && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : {}
async function save(u) {
  if (pool)
    await pool.query(
      'INSERT INTO accounts(key,data) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET data=$2',
      [u.key, u],
    )
  else {
    fs.writeFileSync(file + '.tmp', JSON.stringify({ ...users, [u.key]: u }), { mode: 0o600 })
    fs.renameSync(file + '.tmp', file)
    users[u.key] = u
  }
}
const read = async (key) =>
  pool
    ? (await pool.query('SELECT data FROM accounts WHERE key=$1', [key])).rows[0]?.data
    : users[key]
const str = z.string().trim().min(1).max(120)
const money = z.number().int().positive().max(100000)
const cities = [...new Set(restaurants.map((r) => r.city))]
const coordinates = {
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
}
const profile = z
  .object({
    ...coordinates,
    city: z.enum(cities),
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
    budget: money.default(500),
    address: str.default('City centre'),
    allergens: z.array(str).default([]),
  })
  .refine((p) => (p.lat == null) === (p.lng == null))
const credentials = z.object({
  email: z.string().email().toLowerCase(),
  password: z.string().min(8).max(128),
})
const check = (ok, message) => {
  if (!ok) throw Error(message)
}
app.use('/api/auth', require('express-rate-limit').rateLimit({ limit: 30, windowMs: 60000 }))
app.post(['/api/eval/token', '/api/auth/signup', '/api/auth/login'], async (req, res) => {
  const guest = req.path.toLowerCase().replace(/\/$/, '') === '/api/eval/token'
  const { email, password } = guest ? {} : credentials.parse(req.body)
  const key = guest ? id() : hash(email)
  const token = key + '.' + id()
  await serialize(async () => {
    let u = await read(key)
    const salt = u?.salt || id()
    const digest = guest ? '' : (await derive(password, salt, 64)).toString('hex')
    if (req.path.toLowerCase().replace(/\/$/, '').endsWith('/login'))
      check(
        u && crypto.timingSafeEqual(Buffer.from(u.digest), Buffer.from(digest)),
        'Invalid login',
      )
    else {
      check(!u, 'Account exists')
      u = {
        key,
        salt,
        digest,
        profile: profile.parse(req.body),
        cart: [],
        orders: [],
        sessions: [],
      }
    }
    u.sessions = [hash(token), ...u.sessions.slice(0, 4)]
    await save(u)
  })
  res.json({ token })
})
const stages = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']
function status(o) {
  return o.cancelled ? 'CANCELLED' : stages[Math.min(4, Math.floor((Date.now() - o.time) / 30000))]
}
const dish = (k) => dishes.find((d) => d.id === k)
const restaurant = (k) => restaurants.find((r) => r.id === k)
function eta(r, d, p) {
  const group = restaurants.filter((x) => x.city === r.city)
  const mean = (k) => group.reduce((s, x) => s + x[k], 0) / group.length
  return (
    d.prep_minutes +
    Math.ceil(
      222 *
        Math.hypot(
          r.lat - (p.lat ?? mean('lat')),
          (r.lng - (p.lng ?? mean('lng'))) * Math.cos((r.lat * Math.PI) / 180),
        ),
    )
  )
}
function normalize(a) {
  const key = a.trim().toLowerCase().replace(/[ -]+/g, '_').replace(/s$/, '')
  return (
    {
      milk: 'dairy',
      lactose: 'dairy',
      groundnut: 'peanut',
      peanut_butter: 'peanut',
      soya: 'soy',
      wheat: 'gluten',
      cashew: 'tree_nut',
      almond: 'tree_nut',
      prawn: 'shellfish',
      shrimp: 'shellfish',
      treenut: 'tree_nut',
    }[key] || key
  )
}
function safe(d, p) {
  const allowed =
    p.diet === 'nonveg' || d.veg_type === 'veg' || (p.diet === 'eggetarian' && d.veg_type === 'egg')
  const blocked = p.allergens.map(normalize)
  return (
    allowed &&
    (!p.restrictVeg || d.veg_type === 'veg') &&
    ((p.diet !== 'jain' && !p.restrictJain) || (d.jain_friendly && d.veg_type === 'veg')) &&
    !d.allergens.some(
      (x) => blocked.includes(normalize(x)) || (blocked.includes('nut') && x.includes('nut')),
    )
  )
}
const filters = {
  jain: z.boolean().optional(),
  query: str.optional(),
  cuisine: str.optional(),
  veg: z.boolean().optional(),
  max_price: money.optional(),
  min_rating: z.number().optional(),
  max_eta: money.optional(),
  max_spice: z.number().min(0).max(5).optional(),
  min_spice: z.number().optional(),
  exclude: z.array(str).optional(),
}
const schemas = {
  search_restaurants: filters,
  get_menu: { ...filters, restaurant_id: str },
  add_to_cart: {
    dish_id: str,
    quantity: z.number().int().min(0).max(99).default(1),
    replace_cart: z.boolean().default(false),
    replace_dish_id: str.optional(),
  },
  view_cart: {},
  preview_order: {},
  place_order: { confirmation_id: str, confirm_high_value: z.boolean().optional() },
  track_order: { order_id: str.optional() },
  cancel_order: { order_id: str },
}
const line = z.object({ dish_id: str, name: str, quantity: money, price: money })
const cartSchema = {
  items: z.array(line),
  total: z.number(),
  budget: money,
  eta: z.number().optional(),
}
const orderSchema = {
  ...cartSchema,
  order_id: str,
  status: str,
  address: str,
  time: z.number(),
  cancelled: z.boolean().optional(),
}
const descriptions = {
  search_restaurants:
    'Find open restaurants in the account city. Query a dish by name, max_price is per portion in INR and max_eta is minutes. Your profile always applies.',
  get_menu:
    'Use a restaurant_id from search_restaurants. Check spice, ETA, allergens and price before adding a dish.',
  add_to_cart:
    'Increment quantity, zero removes. replace_dish_id sets absolute quantity for that item. Use replace_cart only with permission. Edits invalidate previews.',
  view_cart: 'Read the signed-in account’s items, ETA, spending limit and total.',
  preview_order:
    'Show the full preview to the user and wait for approval. Replaces previous confirmation IDs. Expires after five minutes.',
  place_order:
    'Use confirmation_id only after approval. On the high-value warning get fresh approval, then repeat with confirm_high_value=true.',
  track_order: 'Fetch an order by order_id or the latest for this account.',
  cancel_order: 'Cancel the requested order_id while placed or accepted, at the owner’s request.',
}
const outputs = {
  search_restaurants: {
    restaurants: z.array(
      z.object({
        id: str,
        name: str,
        rating: z.number(),
        cuisine: str,
        eta: z.number(),
        price: money,
      }),
    ),
  },
  get_menu: {
    dishes: z.array(
      z.object({
        id: str,
        name: str,
        price: money,
        eta: money,
        restaurant_id: str,
        prep_minutes: money,
        veg_type: str,
        allergens: z.array(str),
        rating: z.number(),
        spice_level: z.number(),
        jain_friendly: z.boolean(),
      }),
    ),
  },
  add_to_cart: cartSchema,
  view_cart: cartSchema,
  preview_order: { ...cartSchema, confirmation_id: str, requires_second_confirmation: z.boolean() },
  place_order: orderSchema,
  track_order: orderSchema,
  cancel_order: orderSchema,
}
function execute(u, name, input) {
  check(Object.hasOwn(schemas, name), 'Unknown tool')
  const a = z.object(schemas[name]).strict().parse(input)
  // A conversation may add restrictions but never loosen the stored profile.
  const p = {
    ...u.profile,
    allergens: u.profile.allergens.concat(u.avoiding || []),
    restrictVeg: !!u.vegetarian,
    restrictJain: !!u.jain,
    budget: Math.min(u.profile.budget, u.limit ?? Infinity),
  }
  const total = (items) => items.reduce((s, i) => s + i.price * i.quantity, 0)
  const cart = () => ({
    items: u.cart,
    total: total(u.cart),
    budget: p.budget,
    eta: Math.max(
      0,
      ...u.cart.map((i) => {
        const item = dish(i.dish_id)
        return eta(restaurant(item.restaurant_id), item, p)
      }),
    ),
  })
  const matches = (r, d) =>
    safe(d, { ...p, allergens: p.allergens.concat(a.exclude || []) }) &&
    (!a.jain || d.jain_friendly) &&
    (!a.veg || d.veg_type === 'veg') &&
    (!a.query ||
      [r.name, d.name, r.cuisine].some((s) => s.toLowerCase().includes(a.query.toLowerCase()))) &&
    d.price <= Math.min(a.max_price || Infinity, p.budget) &&
    eta(r, d, p) <= (a.max_eta || Infinity) &&
    d.spice_level <= (a.max_spice ?? 5) &&
    d.spice_level >= (a.min_spice ?? 0)
  if (name === 'search_restaurants' || name === 'get_menu') {
    const results = []
    for (const r of restaurants) {
      if (
        r.city !== p.city ||
        !r.is_open ||
        (a.restaurant_id && r.id !== a.restaurant_id) ||
        r.rating < (a.min_rating || 0) ||
        (a.cuisine && !r.cuisine.toLowerCase().includes(a.cuisine.toLowerCase()))
      )
        continue
      const menu = dishes.filter((d) => d.restaurant_id === r.id && matches(r, d))
      if (name === 'get_menu') return { dishes: menu.map((d) => ({ ...d, eta: eta(r, d, p) })) }
      if (menu.length)
        results.push({
          id: r.id,
          name: r.name,
          cuisine: r.cuisine,
          rating: r.rating,
          price: Math.min(...menu.map((d) => d.price)),
          eta: Math.min(...menu.map((d) => eta(r, d, p))),
        })
    }
    return name === 'get_menu'
      ? { dishes: [] }
      : { restaurants: results.sort((x, y) => y.rating - x.rating) }
  }
  if (name === 'view_cart') return cart()
  if (name === 'add_to_cart') {
    const d = dish(a.dish_id)
    if (a.replace_dish_id)
      check(
        u.cart.some((i) => i.dish_id === a.replace_dish_id),
        'Choose an item already in your cart',
      )
    const items = a.replace_cart ? [] : u.cart.filter((i) => i.dish_id !== a.replace_dish_id)
    check(
      d &&
        (a.quantity === 0 || safe(d, p)) &&
        restaurant(d.restaurant_id).is_open &&
        restaurant(d.restaurant_id).city === p.city,
      'Unavailable or conflicts with profile',
    )
    check(
      items.every((i) => dish(i.dish_id).restaurant_id === d.restaurant_id),
      'One restaurant per cart',
    )
    const quantity =
      a.quantity === 0 || a.replace_dish_id === d.id
        ? a.quantity
        : a.quantity + (items.find((i) => i.dish_id === d.id)?.quantity || 0)
    check(quantity <= 99, 'Maximum 99 portions per item')
    const next = items.filter((i) => i.dish_id !== d.id)
    if (quantity) next.push({ dish_id: d.id, name: d.name, price: d.price, quantity })
    check(
      total(next) <= p.budget,
      '₹' +
        total(next) +
        ' exceeds your ₹' +
        p.budget +
        ' budget. Try fewer portions or a cheaper dish.',
    )
    if (u.invite && (!next.length || d.restaurant_id !== u.invite.shop)) delete u.invite
    if (!next.length) delete u.limit
    u.cart = next
    delete u.pending
    delete u.offer
    delete u.again
    delete u.preview
    return cart()
  }
  if (name === 'preview_order' || name === 'place_order') {
    check(
      u.cart.length &&
        total(u.cart) <= p.budget &&
        u.cart.every(
          (i) => safe(dish(i.dish_id), p) && restaurant(dish(i.dish_id).restaurant_id).is_open,
        ),
      'No eligible cart',
    )
    if (name === 'preview_order') {
      u.preview = { confirmation_id: id(), expires: Date.now() + 300000 }
      delete u.pending
      delete u.offer
      delete u.again
      return {
        ...cart(),
        confirmation_id: u.preview.confirmation_id,
        requires_second_confirmation: total(u.cart) > 2000,
      }
    }
    check(
      u.preview?.confirmation_id === a.confirmation_id && u.preview.expires > Date.now(),
      'Preview again',
    )
    if (total(u.cart) > 2000 && !u.preview.warned) {
      u.preview.warned = true
      return { error: 'Above ₹2,000. Confirm again with confirm_high_value=true' }
    }
    check(total(u.cart) <= 2000 || a.confirm_high_value, 'Confirm high value again')
    u.orders.unshift({
      ...cart(),
      address: p.address,
      time: Date.now(),
      order_id: id().slice(0, 12),
    })
    u.cart = []
    delete u.invite
    delete u.limit
    delete u.pending
    delete u.offer
    delete u.preview
  }
  const o = a.order_id ? u.orders.find((x) => x.order_id === a.order_id) : u.orders[0]
  check(o, 'No matching order')
  if (name === 'cancel_order') {
    check(['PLACED', 'ACCEPTED'].includes(status(o)), 'Cancellation window closed')
    o.cancelled = true
  }
  return { ...o, address: o.address || p.address, status: status(o) }
}
function describeCall(name, args, result) {
  // The trace is visible on screen. Exclude bearer tokens, delivery addresses and checkout IDs.
  if (name === 'search_restaurants') return result.restaurants.length + ' shops'
  if (name === 'get_menu') return args.restaurant_id + ' · ' + result.dishes.length + ' dishes'
  if (name === 'add_to_cart') return args.dish_id + ' · ₹' + result.total
  if (name === 'preview_order') return '₹' + result.total + ' · awaiting approval'
  if (name === 'view_cart') return result.items.length + ' lines'
  if (result.error) return 'extra confirmation needed'
  return result.status
}
const chat = require('./chat.cjs')
const group = require('./group.cjs')
async function locate(secret) {
  if (!pool) return Object.values(users).find((u) => u.invite?.digest === secret)
  const row = await pool.query("SELECT data FROM accounts WHERE data->'invite'->>'digest'=$1", [
    secret,
  ])
  return row.rows[0]?.data
}
group(app, { hash, locate, serialize, save, execute, safe, check })
let queue = Promise.resolve()
function run(token, fn, clearOnFailure = false) {
  return serialize(async () => {
    const u = await read(token.split('.')[0])
    check(u?.sessions.includes(hash(token)), 'Unauthorized')
    const copy = structuredClone(u)
    let result
    try {
      result = fn(copy)
    } catch (error) {
      // A rejected edit must not leave an older chat approval armed.
      if (clearOnFailure && (u.pending || u.offer)) {
        const reset = structuredClone(u)
        delete reset.pending
        delete reset.offer
        delete reset.again
        delete reset.preview
        await save(reset)
      }

      throw error
    }
    if (JSON.stringify(copy) !== JSON.stringify(u)) await save(copy)
    return result
  })
}
function serialize(fn) {
  const task = queue.then(fn)
  queue = task.catch(() => {})
  return task
}
app.use(async (req, res, next) => {
  req.token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64}\.[a-f0-9]{64})$/i)?.[1] || ''
  if (!req.token || !(await read(req.token.split('.')[0]))?.sessions.includes(hash(req.token)))
    return res.sendStatus(401)
  next()
})
app.get('/mcp', (req, res) => res.sendStatus(405))
app.post('/mcp', async (req, res) => {
  const server = new McpServer({ name: 'twiggy', version: '1.0.0' })
  for (const [name, inputSchema] of Object.entries(schemas)) {
    server.registerTool(
      name,
      {
        description: descriptions[name],
        inputSchema,
        outputSchema: outputs[name],
      },
      async (args) => {
        try {
          // Validate inside the transaction so an invalid response cannot commit an unseen order.
          const data = await run(req.token, (u) => {
            const result = execute(u, name, args)
            return result.error ? result : z.object(outputs[name]).parse(result)
          })
          const output = data.error ? undefined : data
          return {
            structuredContent: output,
            isError: !!data.error,
            content: [{ type: 'text', text: JSON.stringify(output ?? data) }],
          }
        } catch (e) {
          return { isError: true, content: [{ type: 'text', text: e.message }] }
        }
      },
    )
  }
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  res.on('close', () => server.close())
  await server.connect(transport)
  await transport.handleRequest(req, res, req.body)
})
app.post('/api/share', async (req, res) => {
  const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(req.body)
  res.json(
    await run(req.token, (u) => {
      delete u.invite
      if (!enabled) return { active: false }
      const shop = group.kitchen(u.cart)
      check(shop, 'Choose a dish before inviting friends.')
      const secret = id()
      u.invite = { digest: hash(secret), shop, expires: Date.now() + 1800000 }
      return { secret, expires: u.invite.expires }
    }),
  )
})
app.post('/api/profile', async (req, res) => {
  const updates = z.object({ budget: money, address: str.optional() }).strict().parse(req.body)
  res.json(
    await run(req.token, (u) => {
      const current = execute(u, 'view_cart', {})
      check(
        updates.budget >= current.total,
        'Remove items before lowering your budget below the cart total.',
      )
      Object.assign(u.profile, updates)
      delete u.limit
      delete u.preview
      delete u.offer
      delete u.pending
      delete u.again
      return u.profile
    }),
  )
})
app.get('/api/state', async (req, res) =>
  res.json(
    await run(req.token, (u) => ({
      profile: u.profile,
      action:
        u.chatSession !== hash(req.token)
          ? null
          : u.offer?.expires > Date.now()
            ? 'Review alternative'
            : u.pending &&
                u.pending === u.preview?.confirmation_id &&
                u.preview.expires > Date.now()
              ? u.again
                ? 'Confirm high-value order'
                : 'Confirm ₹' + u.cart.reduce((n, i) => n + i.price * i.quantity, 0)
              : null,
      avoiding: u.avoiding || [],
      restrictions: { veg: !!u.vegetarian, jain: !!u.jain },
      inviteUntil: u.invite?.expires || 0,
      cart: execute(u, 'view_cart', {}),
      order: u.orders.length ? execute(u, 'track_order', {}) : null,
    })),
  ),
)
app.post('/api/tools/:name', async (req, res) => {
  check(Object.hasOwn(schemas, req.params.name), 'Unknown tool')
  res.json(await run(req.token, (u) => execute(u, req.params.name, req.body)))
})
app.get('/api/events', async (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store',
    'X-Accel-Buffering': 'no',
  })
  res.flushHeaders()
  let previous = ''
  let cartSnapshot
  async function push() {
    try {
      const { order, cart } = await run(req.token, (u) => ({
        order: u.orders.length ? execute(u, 'track_order', {}) : null,
        cart: JSON.stringify([
          u.cart,
          u.invite?.digest,
          u.profile.budget,
          u.avoiding,
          u.vegetarian,
          u.jain,
          u.limit,
          u.preview?.confirmation_id,
          u.preview?.warned,
        ]),
      }))
      if (cartSnapshot !== undefined && cartSnapshot !== cart)
        res.write('data: {"cartChanged":true}\n\n')
      cartSnapshot = cart
      const data = JSON.stringify(order)
      if (data !== previous) res.write('data: ' + data + '\n\n')
      else res.write(': heartbeat\n\n')
      previous = data
    } catch {
      res.end()
    }
  }
  const timer = setInterval(push, 3000)
  res.on('close', () => clearInterval(timer))
  await push()
})
app.post('/api/logout', async (req, res) => {
  await run(req.token, (u) => {
    u.sessions = u.sessions.filter((s) => s !== hash(req.token))
  })
  res.sendStatus(204)
})
app.post('/api/chat', async (req, res) => {
  res.type('application/x-ndjson')
  res.set('X-Accel-Buffering', 'no')
  const send = (data) => res.write(JSON.stringify(data) + '\n')
  try {
    const reply = await run(
      req.token,
      (u) => {
        const session = hash(req.token)
        if (u.chatSession !== session) {
          delete u.pending
          delete u.offer
          delete u.clarify
          delete u.again
          u.chatSession = session
        }
        return chat(u, str.parse(req.body.message), (name, args) => {
          const started = performance.now()
          try {
            const result = execute(u, name, args)
            send({
              tool: name,
              summary: describeCall(name, args, result),
              ms: Math.round((performance.now() - started) * 100) / 100,
            })
            return result
          } catch (error) {
            send({ tool: name, summary: 'rejected' })
            throw error
          }
        })
      },
      true,
    )
    for (const word of reply.split(' ')) {
      send({ word: word + ' ' })
      if (!process.env.FAST) await new Promise((resolve) => setTimeout(resolve, 28))
    }
  } catch (e) {
    send({ word: e.message })
  }
  res.end()
})
app.use((e, req, res, next) => {
  if (res.headersSent) return next(e)
  if (e instanceof z.ZodError || e instanceof SyntaxError)
    return res.status(400).json({ error: 'Check your input' })
  if (e.code || e instanceof TypeError)
    return res.status(500).json({ error: 'Service temporarily unavailable' })
  res.status(400).json({ error: e.message })
})
async function start() {
  if (pool)
    await pool.query(
      'CREATE TABLE IF NOT EXISTS accounts(key text PRIMARY KEY,data jsonb NOT NULL)',
    )
  if (pool)
    await pool.query(
      "CREATE INDEX IF NOT EXISTS invite_lookup ON accounts ((data->'invite'->>'digest')) WHERE data->'invite' IS NOT NULL",
    )
  const listener = app.listen(process.env.PORT || 3000, () =>
    console.log('Ready', listener.address().port),
  )
}
if (require.main === module) start()
module.exports = { execute, status }
