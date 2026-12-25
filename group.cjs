const { z } = require('zod')
const dishes = require('./twiggy_genie_v1/dishes.json')
const restaurants = require('./twiggy_genie_v1/restaurants.json')

// Only this endpoint accepts invitation secrets. A guest cannot submit cart flags or order IDs.
module.exports = function registerGroup(
  app,
  { hash, locate, serialize, save, execute, safe, check },
) {
  const input = z
    .object({
      diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).default('veg'),
      allergens: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
      dish_id: z
        .string()
        .regex(/^D[0-9]+$/)
        .optional(),
      quantity: z.number().int().min(1).max(10).default(1),
    })
    .strict()
  app.post(
    '/api/invite',
    require('express-rate-limit').rateLimit({ limit: 90, windowMs: 60000 }),
    async (req, res) => {
      const secret = req.get('X-Cart-Invite') || ''
      if (!/^[a-f0-9]{64}$/.test(secret)) return res.sendStatus(404)
      const guest = input.parse(req.body)
      const result = await serialize(async () => {
        const host = await locate(hash(secret))
        if (!host || host.invite.expires <= Date.now()) return null
        const shop = restaurants.find((r) => r.id === host.invite.shop)
        const copy = structuredClone(host)
        const menu = execute(copy, 'get_menu', { restaurant_id: shop.id }).dishes.filter((d) =>
          safe(d, guest),
        )
        if (guest.dish_id) {
          check(
            menu.some((d) => d.id === guest.dish_id),
            'This choice is unavailable for the group.',
          )
          execute(copy, 'add_to_cart', { dish_id: guest.dish_id, quantity: guest.quantity })
          await save(copy)
        }
        const cart = execute(copy, 'view_cart', {})
        return {
          restaurant: shop.name,
          menu: menu.filter((d) => d.price <= cart.budget - cart.total),
          total: cart.total,
        }
      })
      if (!result) return res.status(404).json({ error: 'This invitation has ended.' })
      res.json(result)
    },
  )
}

module.exports.kitchen = (items) => dishes.find((x) => x.id === items[0]?.dish_id)?.restaurant_id
