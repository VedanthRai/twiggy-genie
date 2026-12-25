const $ = (s) => document.getElementById(s)
let token = sessionStorage.token
async function api(path, body) {
  const r = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!r.ok) throw Error(r.status === 401 ? 'Session expired' : (await r.json()).error)
  return r
}
async function refresh() {
  const { profile: p, cart, order } = await (await api('state')).json()
  $('signin').hidden = true
  $('shop').hidden = false
  $('account').textContent = p.city + ' · ' + p.diet + ' · ₹' + p.budget
  const logout = document.createElement('button')
  logout.textContent = 'Sign out'
  logout.onclick = async () => {
    await api('logout', {})
    sessionStorage.removeItem('token')
    location.reload()
  }
  $('account').append(logout)
  $('key').value = token
  if (!$('preferences').contains(document.activeElement)) {
    $('newBudget').value = p.budget
    $('newAddress').value = p.address
  }
  $('cart').textContent =
    cart.items.map((i) => i.quantity + ' × ' + i.name + '   ₹' + i.price * i.quantity).join('\n') ||
    'Your cart is empty.'
  $('amount').textContent = '₹' + cart.total
  $('limits').textContent = 'Avoiding: ' + (p.allergens.join(', ') || 'No listed allergens')
  $('review').disabled = !cart.items.length
  if (order) {
    $('tracking').hidden = false
    $('tracking').textContent =
      order.order_id + ' · ' + order.status.replaceAll('_', ' ') + '\n' + order.address
  }
}
async function login(path, body) {
  try {
    token = sessionStorage.token = (await (await api(path, body)).json()).token
    await refresh()
    watchOrders()
  } catch (e) {
    $('error').textContent = e.message
  }
}
$('auth').onsubmit = (e) => {
  e.preventDefault()
  const data = Object.fromEntries(new FormData(e.target))
  data.budget = Number(data.budget)
  for (const k of ['lat', 'lng']) {
    if (data[k]) data[k] = Number(data[k])
    else delete data[k]
  }
  data.allergens = data.allergens
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
  if (!data.address) delete data.address
  login('auth/' + ($('profile').hidden ? 'login' : 'signup'), data)
}
$('demo').onclick = () =>
  login('eval/token', { city: 'Bengaluru', diet: 'nonveg', allergens: [], budget: 800 })
$('copy').onclick = () => navigator.clipboard.writeText(token)
function bubble(text, cls) {
  const el = document.createElement('p')
  el.textContent = text
  el.className = cls
  $('feed').append(el)
  el.scrollIntoView({ block: 'nearest' })
  return el
}
let busy = false
async function send(message) {
  if (busy || !message.trim()) return
  busy = true
  $('msg').value = ''
  bubble(message, 'mine')
  const trace = bubble('', 'trace')
  const reply = bubble('', 'reply')
  const calls = new Set()
  try {
    const response = await api('chat', { message })
    let buffer = ''
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      buffer += chunk
      const lines = buffer.split('\n')
      buffer = lines.pop()
      for (const line of lines) {
        const event = JSON.parse(line)
        if (event.tool) {
          calls.add(event.tool)
          trace.textContent = [...calls].join(' → ')
          trace.style.font = '12px monospace'
        } else reply.textContent += event.word
      }
      $('feed').scrollTop = $('feed').scrollHeight
    }
    await refresh()
    if ($('speak').checked) speechSynthesis.speak(new SpeechSynthesisUtterance(reply.textContent))
  } catch (e) {
    reply.textContent = e.message
  } finally {
    busy = false
  }
}
$('ask').onsubmit = (e) => {
  e.preventDefault()
  send($('msg').value)
}
$('chips').onclick = (e) => {
  if (e.target.tagName === 'BUTTON') send(e.target.textContent)
}
$('review').onclick = () => send('preview')
const Voice = window.SpeechRecognition || window.webkitSpeechRecognition
$('mic').hidden = !Voice
$('mic').onclick = () => {
  const v = new Voice()
  v.lang = 'en-IN'
  v.onresult = (e) => {
    $('msg').value = e.results[0][0].transcript
  }
  v.start()
}
async function watchOrders() {
  while (token) {
    try {
      const events = await api('events')
      let buffer = ''
      for await (const chunk of events.body.pipeThrough(new TextDecoderStream())) {
        buffer += chunk
        const messages = buffer.split('\n\n')
        buffer = messages.pop()
        for (const line of messages) {
          if (!line.startsWith('data: ')) continue
          const order = JSON.parse(line.slice(6))
          if (!order) continue
          bubble('Order ' + order.order_id + ' · ' + order.status.replaceAll('_', ' '), 'progress')
          await refresh()
        }
      }
    } catch (e) {
      if (e.message === 'Session expired') break
    }
    await new Promise((resolve) => setTimeout(resolve, 4000))
  }
}
if (token)
  refresh()
    .then(watchOrders)
    .catch(() => sessionStorage.removeItem('token'))
$('actions').onclick = (e) => {
  if (e.target.tagName === 'BUTTON') send(e.target.value)
}
$('register').onclick = () => {
  const signup = $('profile').hidden
  $('profile').hidden = !signup
  $('login').hidden = signup
  $('register').textContent = signup ? 'Back to login' : 'Create an account'
  $('password').autocomplete = signup ? 'new-password' : 'current-password'
  $('error').textContent = ''
}

$('preferences').onsubmit = async (e) => {
  e.preventDefault()
  try {
    await api('profile', { budget: Number($('newBudget').value), address: $('newAddress').value })
    await refresh()
    $('saved').textContent = 'Saved. Review the cart before ordering.'
  } catch (error) {
    $('saved').textContent = error.message
  }
}
