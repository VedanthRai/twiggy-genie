// Keep search criteria on the menu request so a restaurant hit cannot bypass a dish filter.
let searchVersion = 0
let activeFilters = {}
function row(title, meta, action, callback) {
  const container = document.createElement('section')
  const caption = document.createElement('p')
  const name = document.createElement('strong')
  name.textContent = title
  const button = document.createElement('button')
  button.textContent = action
  button.onclick = callback
  caption.append(name, document.createElement('br'), document.createTextNode(meta))
  container.append(caption, button)
  $('choices').append(container)
}
async function browse(shop) {
  const version = ++searchVersion
  $('choices').replaceChildren()
  $('menuHeading').textContent = shop?.name || 'Restaurants'
  $('back').hidden = !shop
  $('found').textContent = 'Checking available dishes…'
  try {
    const tool = shop ? 'get_menu' : 'search_restaurants'
    const payload = shop ? { ...activeFilters, restaurant_id: shop.id } : activeFilters
    const answer = await (await api('tools/' + tool, payload)).json()
    if (version !== searchVersion) return
    const items = shop ? answer.dishes : answer.restaurants
    $('found').textContent = items.length
      ? items.length + (shop ? ' matching dishes' : ' open restaurants')
      : 'No eligible results. Try fewer filters.'
    for (const x of items) {
      if (shop) {
        const info = [
          x.veg_type,
          x.eta + ' min',
          'Spice ' + x.spice_level + '/5',
          'Allergens: ' + (x.allergens.join(', ') || 'None listed'),
        ]
        row(x.name, info.join(' · '), 'Add · ₹' + x.price, () => {
          if (busy) return
          $('explorer').close()
          send('select ' + x.id, x.name)
        })
      } else {
        row(
          x.name,
          x.cuisine + ' · ★ ' + x.rating + ' · From ₹' + x.price + ' · ' + x.eta + ' min',
          'View menu',
          () => browse(x),
        )
      }
    }
  } catch (e) {
    $('found').textContent = e.message
  }
}
$('browse').onclick = () => {
  $('explorer').showModal()
  $('search').requestSubmit()
}
$('search').onsubmit = (e) => {
  e.preventDefault()
  activeFilters = {}
  for (const [key, value] of new FormData(e.currentTarget)) {
    if (!value.trim()) continue
    activeFilters[key] = key === 'query' ? value.trim() : key === 'veg' ? true : Number(value)
  }
  browse()
}
$('closeMenu').onclick = () => $('explorer').close()
$('back').onclick = () => browse()
