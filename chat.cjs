const restaurants = require('./twiggy_genie_v1/restaurants.json')
const dishes = require('./twiggy_genie_v1/dishes.json')
const vocabulary = new Set(dishes.flatMap((d) => d.name.toLowerCase().split(' ')))
const ignored = new Set(
  'spice peanut peanuts dairy light vegetarian gluten free soy under spicy something order food dinner lunch'.split(
    ' ',
  ),
)
const yes = /^(yes|haan|confirm)[.!]?$/

function parse(text, profile, previous) {
  const t = text
    .replace(/\b(biryanis|dosas|desserts|samosas)\b/g, (x) => x.slice(0, -1))
    .replace(/kam teekha/g, 'less spicy')
    .replace(/ke neeche/g, 'under')
  const quantity = Number(
    t.match(/(?:^|order |get |make it |for |add )(\d+)(?=\s+(?!min)|$)/)?.[1] ||
      (/\btwo\b|do plate/.test(t) ? 2 : 1),
  )
  const swap = /swap|less spicy|milder|replace|make it mild/.test(t)
  const cap = Number(t.match(/(?:under|below|₹|within|budget|max)\s*₹?\s*(\d+)/)?.[1] || Infinity)
  const exclude = []
  for (const word of [
    'peanut',
    'dairy',
    'egg',
    'soy',
    'gluten',
    'shellfish',
    'tree nut',
    'nut',
    'milk',
    'groundnut',
  ]) {
    if (new RegExp('(no |without |allergic to |avoid )' + word + '|' + word + '[- ]free').test(t))
      exclude.push(word)
  }
  const filters = {
    max_price: Math.floor(Math.min(profile.budget, cap) / quantity),
    max_eta: Number(t.match(/(\d+)\s*min/)?.[1]) || undefined,
    min_spice: !swap && !t.includes('not spicy') && /spicy|teekha/.test(t) ? 3 : undefined,
    max_spice:
      swap && previous ? previous.spice_level - 1 : /mild|not spicy/.test(t) ? 2 : undefined,
    veg: (/vegetarian|\bveg\b/.test(t) && !/non[- ]?veg/.test(t)) || undefined,
    jain: /\bjain\b/.test(t) || undefined,
    exclude,
  }
  const named = t.match(/from (.+?)(?:,|$)/)?.[1]
  const words = t
    .replace(named || '', '')
    .replace(/(?:less spicy|not spicy|non[- ]?veg)/g, '')
    .replace(/(?:no |without |allergic to |avoid )[\w]+/g, '')
    .split(/[^a-z]+/)
    .filter((w) => w.length > 2 && vocabulary.has(w) && !ignored.has(w))
  const cuisine = restaurants.find((r) => t.includes(r.cuisine.toLowerCase()))?.cuisine
  if (cuisine && cuisine !== 'Biryani') filters.cuisine = cuisine
  if (t.includes('dessert')) filters.cuisine = 'Desserts'
  const query = !swap && words.length ? words.join(' ') : undefined
  return { quantity, swap, filters, named, query, cap }
}

function chat(u, message, call) {
  const t = message
    .trim()
    .toLowerCase()
    .replace('make it one', 'make it 1')
    .replace(/\b(three|four|five|six|seven|eight|nine|ten)\b/g, (w) =>
      String('zero one two three four five six seven eight nine ten'.split(' ').indexOf(w)),
    )
    .replace(/\b(paneer|dosa|biryani|chicken|idli) chahiye/g, '$1')
    .replace(/\b(teekha|teekhi|tikha)\b/g, 'spicy')
    .replace('kam spicy', 'less spicy')
    .replace('do plate', 'two')
    .replace('mera usual', 'my usual')
  const cart = call('view_cart', {})
  const last = cart.items.at(-1)
  function preview() {
    const p = call('preview_order', {})
    u.pending = p.confirmation_id
    const lines = p.items.map((i) => i.quantity + ' × ' + i.name + ' ₹' + i.quantity * i.price)
    return lines.join(', ') + ' • ₹' + p.total + '. Place this order? Reply yes.'
  }
  if (yes.test(t) && u.pending && u.preview?.expires <= Date.now())
    return 'The five-minute preview expired. Type preview to review again.'
  if (yes.test(t) && u.pending) {
    const o = call('place_order', { confirmation_id: u.pending, confirm_high_value: !!u.again })
    if (o.error) {
      u.again = true
      return '₹' + cart.total + ' exceeds ₹2,000. Confirm again with yes?'
    }
    delete u.pending
    delete u.again
    return 'Order ' + o.order_id + ' placed for ₹' + o.total + '.'
  }
  delete u.pending
  delete u.again
  const offer = u.offer
  delete u.offer
  if (yes.test(t) && offer && offer.expires > Date.now()) {
    call('add_to_cart', offer.args)
    return preview()
  }
  if (/^(no|nah|nahi|stop)$/.test(t)) return 'Checkout paused. Your cart is unchanged.'
  if (/^(?:track|status|cancel|where is my order)\b/.test(t)) {
    if (!u.orders.length) return 'There are no orders to track.'
    const o = call('track_order', {})
    return t.includes('cancel') ? call('cancel_order', { order_id: o.order_id }).status : o.status
  }
  if (/^(clear|empty)( my| the)? cart$/.test(t) && last) {
    call('add_to_cart', { dish_id: last.dish_id, replace_cart: true, quantity: 0 })
    return 'Cart cleared.'
  }
  if (/^(?:show (?:my )?|view |review )?(?:cart|checkout|preview|my cart|order preview)$/.test(t))
    return last ? preview() : 'Your cart is empty. What would you like?'
  if (/usual|repeat my order/.test(t)) {
    if (last) return 'You have a cart. Say “clear cart” first to repeat a past order.'
    const old = u.orders.find(
      (o) =>
        !o.cancelled &&
        (!t.includes('from ') ||
          t.includes(
            restaurants
              .find((r) => r.id === dishes.find((d) => d.id === o.items[0].dish_id).restaurant_id)
              .name.toLowerCase(),
          )),
    )
    if (!old) return 'I have no matching past order. What would you like?'
    old.items.forEach((i, n) =>
      call('add_to_cart', { dish_id: i.dish_id, quantity: i.quantity, replace_cart: n === 0 }),
    )
    return preview()
  }
  if (/something nice|^(hi|hello|yes|order|food|anything|something|surprise me)$/.test(t))
    return 'What dish or cuisine would you like?'
  const target =
    cart.items.find((i) =>
      i.name
        .toLowerCase()
        .split(' ')
        .some((w) => w.length > 2 && t.split(/[^a-z]+/).includes(w)),
    ) || last
  const previous = target && dishes.find((d) => d.id === target.dish_id)
  const { quantity, swap, filters, named, query, cap } = parse(t, u.profile, previous)
  if (/make it (?:one|two|three|four|[0-9]+)|^two$|remove|delete/.test(t)) {
    if (!target) return 'Which dish would you like to change?'
    const result = call('add_to_cart', {
      dish_id: target.dish_id,
      replace_dish_id: target.dish_id,
      quantity: /remove|delete/.test(t) ? 0 : quantity,
    })
    return result.items.length ? preview() : 'Your cart is empty.'
  }
  if (swap && previous?.spice_level <= 1)
    return 'That dish is already at the lowest spice level. Would you like a different dish?'
  if (swap && !last) return 'Which dish would you like to replace?'
  const adding = /^(also |add )/.test(t) && last && !swap
  const count = swap ? target.quantity : quantity
  const available =
    Math.min(cap, u.profile.budget) -
    (swap || adding ? cart.total : 0) +
    (swap ? target.price * count : 0)
  filters.max_price = Math.floor(available / count)
  if (!Number.isInteger(count) || count < 1 || count > 99)
    return 'How many portions would you like, from 1 to 99?'
  if (filters.max_price < 1) return 'That exceeds your budget. Would you like fewer portions?'
  if (
    !query &&
    !named &&
    !swap &&
    !filters.cuisine &&
    !/spicy|teekha|lunch|dinner|jain|breakfast|food|suggest|recommend|kuch/.test(t)
  )
    return 'What dish or cuisine would you like?'
  if (/suggest|recommend|kuch/.test(t) && !named && !query && !filters.cuisine) {
    const hour = Number(
      new Date().toLocaleString('en-GB', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        hourCycle: 'h23',
      }),
    )
    filters.cuisine =
      hour < 11
        ? 'South Indian'
        : hour < 16
          ? 'North Indian'
          : hour < 19
            ? 'Street Food'
            : 'Healthy'
  }
  const requested =
    named &&
    restaurants.find(
      (r) => r.name.toLowerCase() === named && r.city === u.profile.city && r.is_open,
    )
  const sameShop =
    adding || (swap && cart.items.length > 1) ? previous.restaurant_id : requested?.id
  const args = { ...filters, query }
  function find(criteria, shop) {
    const list = call('search_restaurants', criteria).restaurants
    for (const r of list) {
      if (shop && r.id !== shop) continue
      const menu = call('get_menu', { ...criteria, restaurant_id: r.id }).dishes
      const d = menu
        .filter((x) => !swap || x.id !== target.dish_id)
        .sort((a, b) => b.rating - a.rating)[0]
      if (d) return { r, d }
    }
  }
  let match = find(args, sameShop)
  let reason =
    named && !requested ? 'I cannot find ' + named + ' open in ' + u.profile.city + '.' : ''
  if (!match && (query || filters.cuisine) && !swap) {
    reason =
      'No safe match for ' +
      (query || filters.cuisine) +
      ' within ₹' +
      Math.min(cap, u.profile.budget) +
      ' in ' +
      u.profile.city +
      '.'
    if (query) match = find({ ...filters, query: query.split(' ')[0] }, sameShop)
    if (!match && !filters.cuisine && count === 1) match = find(filters, sameShop)
  }
  if (!match)
    return (
      (count > 1
        ? 'For ' + count + ' portions your limit is ₹' + filters.max_price + ' each. '
        : '') +
      (reason || 'No safe match within ₹' + u.profile.budget + ' for that request.') +
      ' Would you like another dish?'
    )
  const { r, d } = match
  const change = {
    dish_id: d.id,
    quantity: count,
    replace_cart: !swap && !adding,
    replace_dish_id: swap ? target.dish_id : undefined,
  }
  if (reason || (last && !swap && !adding)) {
    u.offer = { args: change, expires: Date.now() + 300000 }
    return (
      (reason || 'You already have a cart.') +
      ' ' +
      (change.replace_cart && last ? 'Replace it with ' : 'Try ') +
      count +
      ' × ' +
      d.name +
      ' from ' +
      r.name +
      ' for ₹' +
      d.price * count +
      ' instead? Reply yes to preview.'
    )
  }
  call('add_to_cart', change)
  return r.name + ' · ' + d.eta + ' min · ' + preview()
}
module.exports = chat
