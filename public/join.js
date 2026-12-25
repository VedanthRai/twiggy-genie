const $ = (id) => document.getElementById(id)
const invitation = location.hash.slice(1)
history.replaceState(null, '', location.pathname)
let waiting = false
function node(tag, text) {
  const el = document.createElement(tag)
  el.textContent = text
  return el
}
async function submit(dish) {
  if (waiting) return
  waiting = true
  $('notice').textContent = 'Checking availability…'
  $('menu').replaceChildren()
  $('filter').inert = true
  try {
    const request = {
      diet: $('diet').value,
      allergens: $('allergens')
        .value.split(',')
        .map((x) => x.trim())
        .filter(Boolean),
      dish_id: dish?.id,
    }
    const response = await fetch('/api/invite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Cart-Invite': invitation },
      body: JSON.stringify(request),
    })
    const data = await response.json()
    if (!response.ok) throw Error(data.error || 'Ask the host for a new invitation.')
    $('notice').textContent =
      (dish ? 'Added ' + dish.name + '. ' : '') + data.restaurant + ' · Group total ₹' + data.total
    if (!data.menu.length) $('menu').textContent = 'No eligible dishes within the remaining budget.'
    for (const item of data.menu) {
      const row = node('article', '')
      const info = node('div', '')
      info.append(
        node('h2', item.name),
        node('small', item.veg_type + ' · Spice ' + item.spice_level + '/5 · ' + item.eta + ' min'),
        node('small', 'Listed allergens: ' + (item.allergens.join(', ') || 'None listed')),
      )
      const button = node('button', 'Add one · ₹' + item.price)
      button.onclick = () => submit(item)
      row.append(info, button)
      $('menu').append(row)
    }
  } catch (e) {
    $('notice').textContent = e.message
  } finally {
    waiting = false
    $('filter').inert = false
  }
}
$('filter').oninput = () => $('menu').replaceChildren()
$('filter').onsubmit = (e) => {
  e.preventDefault()
  submit()
}
