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
    .replace(/\b(\d{1,3}),(\d{3})\b/g, '$1$2')
    .replace(/\bhalf an hour\b/g, '30 minutes')
    .replace(/\b(\d+)\s*hours?\b/g, (_, h) => Number(h) * 60 + ' minutes')
    .replace(/\b(?:less than|up to|at most|not more than)\s+(?:rs\.? )?(\d+)/g, 'under $1')
    .replace(/\b(?:under|within|below|in) (\d+)\s*min/g, '$1 min')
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
    'lactose',
    'wheat',
    'cashew',
    'almond',
    'prawn',
    'shrimp',
    'soya',
    'treenut',
  ]) {
    if (
      new RegExp(
        '(?:no |without |allergic to |avoid |exclude |allergy to |allergy: |allergies: |can.t eat |allergic to )(?:[a-z ]+(?:, | and | or ))?' +
          word +
          's?\\b|\\b' +
          word +
          's?[- ](?:free|allergy|allergies)',
      ).test(t)
    )
      exclude.push(word)
  }
  const filters = {
    max_price: Math.floor(Math.min(profile.budget, cap) / quantity),
    max_eta: Number(t.match(/(\d+)\s*min/)?.[1]) || undefined,
    min_spice: !swap && !t.includes('not spicy') && /spicy|teekha/.test(t) ? 3 : undefined,
    max_spice:
      swap && previous && /less spicy|milder|mild/.test(t)
        ? previous.spice_level - 1
        : /mild|not spicy/.test(t)
          ? 2
          : undefined,
    veg: (/vegetarian|\bveg\b/.test(t) && !/non[- ]?veg/.test(t)) || undefined,
    jain: /\bjain\b/.test(t) || undefined,
    exclude,
  }
  const named = t.match(/from (.+?)(?:,|$)/)?.[1]
  const words = t
    .replace(/\b(?:two|for|more|now|too|please|another|want|give|fast|cheap|just|all)\b/g, ' ')
    .replace(named || '', '')
    .replace(/(?:less spicy|not spicy|non[- ]?veg)/g, '')
    .replace(/(?:no |without |allergic to |avoid |exclude )[\w]+/g, '')
    .split(/[^a-z]+/)
    .filter((w) => w.length > 2 && vocabulary.has(w) && !ignored.has(w))
  const cuisine = restaurants.find((r) => t.includes(r.cuisine.toLowerCase()))?.cuisine
  if (cuisine && cuisine !== 'Biryani') filters.cuisine = cuisine
  if (t.includes('dessert')) filters.cuisine = 'Desserts'
  const replacement = swap ? t.match(/(?:with|for|instead of) (.+)$/)?.[1] : null
  const desired = replacement
    ?.split(/[^a-z]+/)
    .filter((w) => vocabulary.has(w) && !ignored.has(w) && w.length > 2)
  const query = swap ? desired?.join(' ') || undefined : words.length ? words.join(' ') : undefined
  return { quantity, swap, filters, named, query, cap }
}

function chat(u, message, call) {
  const t = message
    .trim()
    .toLowerCase()
    .replace(/^(?:make it|for) one$/, 'make it 1')
    .replace(/^(?:make it|for) two$/, 'make it 2')
    .replace(/^(?:make it|for) three$/, 'make it 3')
    .replace(/^([a-z]+) (?:ke badle|ki jagah) (.+)$/, 'swap $1 for $2')
    .replace(/(\d+) minute(?:s)? (?:mein|me)/g, '$1 minutes')
    .replace(/(?:ek|one) plate/g, '1')
    .replace(/(\d+) ke andar/g, 'under $1')
    .replace(/\b(?:haan ji|ha ji|haan kar do)\b/g, 'yes')
    .replace('make that', 'make it')
    .replace('make them', 'make it')
    .replace('change it to', 'make it')
    .replace(/\b(less hot|not as spicy|less heat)\b/g, 'less spicy')
    .replace(
      /\b(do|teen|char) (?:plate|plates|portion|portions)\b/g,
      (_, n) => ({ do: 'two', teen: '3', char: '4' })[n],
    )
    .replace(/(\d+)\s*(?:rupaye|rupees|rs) (?:ke neeche|ke andar)/g, 'under $1')
    .replace(/\b(three|four|five|six|seven|eight|nine|ten)\b/g, (w) =>
      String('zero one two three four five six seven eight nine ten'.split(' ').indexOf(w)),
    )
    .replace(/\b(paneer|dosa|biryani|chicken|idli) chahiye/g, '$1')
    .replace(/\b(teekha|teekhi|tikha)\b/g, 'spicy')
    .replace('kam spicy', 'less spicy')
    .replace('do plate', 'two')
    .replace('mera usual', 'my usual')
  if (/^(?:reset|clear) (?:chat |extra )?(?:restrictions|allergies|filters)$/.test(t)) {
    delete u.avoiding
    delete u.limit
    delete u.vegetarian
    delete u.jain
    delete u.offer
    delete u.preview
    delete u.pending
    delete u.again
    return 'Chat filters cleared. Your saved profile still applies.'
  }
  const cart = call('view_cart', {})
  const question = u.clarify
  delete u.clarify
  const last = cart.items.at(-1)
  function preview() {
    const p = call('preview_order', {})
    u.pending = p.confirmation_id
    const lines = p.items.map((i) => i.quantity + ' × ' + i.name + ' ₹' + i.quantity * i.price)
    const source = dishes.find((d) => d.id === p.items[0].dish_id)
    const shop = restaurants.find((r) => r.id === source.restaurant_id)
    const allergens = [
      ...new Set(p.items.flatMap((i) => dishes.find((d) => d.id === i.dish_id).allergens)),
    ]
    return (
      [
        shop.name,
        lines.join(', '),
        'Total ₹' + p.total,
        'Listed allergens: ' + (allergens.join(', ') || 'none'),
        'Deliver to ' + u.profile.address,
      ].join(' • ') + '. Place this order? Reply yes.'
    )
  }
  if (yes.test(t) && !u.pending && !u.offer && last)
    return 'Review the current cart first. Type preview to continue.'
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
  // A non-approval also revokes the server-side ID from the previous chat turn.
  delete u.preview
  const offer = u.offer
  delete u.offer
  if (yes.test(t) && offer && offer.expires > Date.now()) {
    call('add_to_cart', offer.args)
    return preview()
  }
  if (/^select d[0-9]+$/.test(t)) {
    const choice = dishes.find((x) => x.id === t.slice(7).toUpperCase())
    if (!choice) return 'Which menu item did you mean?'
    const item = call('get_menu', { restaurant_id: choice.restaurant_id }).dishes.find(
      (x) => x.id === choice.id,
    )
    if (!item) return 'That item is unavailable. Would you like another dish?'
    if (last && dishes.find((x) => x.id === last.dish_id).restaurant_id !== choice.restaurant_id) {
      u.offer = {
        args: { dish_id: choice.id, quantity: 1, replace_cart: true },
        expires: Date.now() + 300000,
      }
      return (
        'Switch restaurant and replace your cart with ' +
        choice.name +
        ' for ₹' +
        choice.price +
        '? Reply yes to preview.'
      )
    }
    call('add_to_cart', { dish_id: choice.id })
    return preview()
  }
  if (/^(no|nah|nahi|stop)$/.test(t)) return 'Checkout paused. Your cart is unchanged.'
  // Keep chat-specific restrictions across edits, alternate offers, and direct tool calls.
  const request = parse(t, u.profile)
  const requestedLimits = request.filters
  if (Number.isFinite(request.cap)) {
    u.limit = Math.min(request.cap, u.limit ?? Infinity)
    delete u.preview
    if (!request.cap)
      return 'No dishes fit a zero budget. Say reset filters to return to your saved limit.'
  }
  if (requestedLimits.exclude.length || requestedLimits.veg || requestedLimits.jain) {
    u.avoiding = [...new Set([...(u.avoiding || []), ...requestedLimits.exclude])]
    if (requestedLimits.veg) u.vegetarian = true
    if (requestedLimits.jain) u.jain = true
    delete u.preview
    const eligible = cart.items.filter((i) => {
      const entry = dishes.find((d) => d.id === i.dish_id)
      const menu = call('get_menu', { restaurant_id: entry.restaurant_id })
      return menu.dishes.some((d) => d.id === entry.id)
    })
    if (eligible.length !== cart.items.length) {
      for (const item of cart.items) {
        if (!eligible.includes(item)) call('add_to_cart', { dish_id: item.dish_id, quantity: 0 })
      }
      return 'I removed items that conflict with your new restrictions. What would you like instead?'
    }
  }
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
    if (!target) {
      if (!/remove|delete/.test(t) && Number.isInteger(quantity) && quantity > 0 && quantity <= 99)
        u.clarify = { quantity, expires: Date.now() + 300000 }
      return 'Which dish would you like to change?'
    }
    const result = call('add_to_cart', {
      dish_id: target.dish_id,
      replace_dish_id: target.dish_id,
      quantity: /remove|delete/.test(t) ? 0 : quantity,
    })
    return result.items.length ? preview() : 'Your cart is empty.'
  }
  if (swap && previous?.spice_level <= 1 && /less spicy|milder|mild/.test(t))
    return 'That dish is already at the lowest spice level. Would you like a different dish?'
  if (swap && !last) return 'Which dish would you like to replace?'
  const adding = /^(also |add )/.test(t) && last && !swap
  const continueEdit = question?.expires > Date.now() && quantity === 1 && query && !last
  const count = swap ? target.quantity : continueEdit ? question.quantity : quantity
  const available =
    Math.min(cap, u.profile.budget, u.limit ?? Infinity) -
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
  if (!match && /suggest|recommend|kuch/.test(t) && !query && !named) {
    match = find({ ...filters, cuisine: undefined }, sameShop)
  }
  if (!match && !swap && query && query.includes(' ')) {
    // Match intervening words, e.g. "chicken biryani" with "Hyderabadi Chicken Dum Biryani".
    const terms = query.split(' ')
    const candidates = call('search_restaurants', { ...filters, query: terms[0] }).restaurants
    for (const r of candidates) {
      if (sameShop && sameShop !== r.id) continue
      const d = call('get_menu', { ...filters, restaurant_id: r.id, query: terms[0] })
        .dishes.filter((x) => terms.every((w) => x.name.toLowerCase().split(' ').includes(w)))
        .sort((x, y) => y.rating - x.rating)[0]
      if (d) {
        match = { r, d }
        break
      }
    }
  }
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
  if (!match && count > 1 && query && !swap && !adding) {
    // Price fewer portions without increasing the user's limit.
    const limit = Math.min(cap, u.profile.budget, u.limit ?? Infinity)
    const single = find({ ...filters, max_price: limit, query }, sameShop)
    if (single) {
      const quote = single.d.price * count
      const fits = Math.floor(limit / single.d.price)
      return (
        count +
        ' × ' +
        single.d.name +
        ' would cost ₹' +
        quote +
        '. Your limit covers ' +
        fits +
        ' portions. Would you like to change the quantity?'
      )
    }
  }
  if (!match && filters.cuisine && !swap && !query) {
    const other = find({ ...filters, cuisine: undefined }, sameShop)
    if (other) {
      u.offer = {
        args: { dish_id: other.d.id, quantity: count, replace_cart: !adding },
        expires: Date.now() + 300000,
      }
      return (
        (reason || 'No safe match for that cuisine.') +
        ' Would you consider ' +
        count +
        ' × ' +
        other.d.name +
        ' from ' +
        other.r.name +
        ' for ₹' +
        other.d.price * count +
        ' as a different cuisine' +
        (last && !adding ? ' replacing your current cart' : '') +
        '? Say yes for a preview.'
      )
    }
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
  return d.eta + ' min · ' + preview()
}
module.exports = chat
