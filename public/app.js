const $=s=>document.getElementById(s)
let token=sessionStorage.token
async function api(path,body){
 const r=await fetch('/api/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)})
 if(!r.ok)throw Error(r.status===401?'Session expired':(await r.json()).error)
 return r
}
async function refresh(){
 const {profile:p,cart,order}=await (await api('state')).json()
 $('signin').hidden=true
 $('shop').hidden=false
 $('account').textContent=p.city+' · '+p.diet+' · ₹'+p.budget
 const logout=document.createElement('button')
 logout.textContent='Sign out'
 logout.onclick=()=>{sessionStorage.removeItem('token');location.reload()}
 $('account').append(logout)
 $('key').value=token
 $('cart').textContent=cart.items.map(i=>i.quantity+' × '+i.name+'   ₹'+i.price*i.quantity).join('\n')||'Your cart is empty.'
 $('amount').textContent='₹'+cart.total
 $('limits').textContent='Avoiding: '+(p.allergens.join(', ')||'No listed allergens')
 $('review').disabled=!cart.items.length
 if(order){
 $('tracking').hidden=false
 $('tracking').textContent=order.order_id+' · '+order.status.replaceAll('_',' ')+'\n'+p.address
 }
}
async function login(path,body){
 try{
 token=sessionStorage.token=(await (await api(path,body)).json()).token
 await refresh()
 }catch(e){$('error').textContent=e.message}
}
$('auth').onsubmit=e=>{
 e.preventDefault()
 const data=Object.fromEntries(new FormData(e.target))
 data.budget=Number(data.budget)
 data.allergens=data.allergens.split(',').map(x=>x.trim()).filter(Boolean)
 if(!data.address)delete data.address
 login('auth/'+e.submitter.value,data)
}
$('demo').onclick=()=>login('eval/token',{city:'Bengaluru',diet:'nonveg',allergens:[],budget:800})
$('copy').onclick=()=>navigator.clipboard.writeText(token)
function bubble(text,cls){
 const el=document.createElement('p')
 el.textContent=text
 el.className=cls
 $('feed').append(el)
 el.scrollIntoView({block:'nearest'})
 return el
}
let busy=false
async function send(message){
 if(busy||!message.trim())return
 busy=true
 $('msg').value=''
 bubble(message,'mine')
 const trace=bubble('','trace')
 const reply=bubble('','reply')
 const calls=new Set()
 try{
 const response=await api('chat',{message})
 let buffer=''
 for await(const chunk of response.body.pipeThrough(new TextDecoderStream())){
 buffer+=chunk
 const lines=buffer.split('\n')
 buffer=lines.pop()
 for(const line of lines){
 const event=JSON.parse(line)
 if(event.tool){
 calls.add(event.tool)
 trace.textContent=[...calls].join(' → ')
 trace.style.font='12px monospace'
 }else reply.textContent+=event.word
 }
 $('feed').scrollTop=$('feed').scrollHeight
 }
 await refresh()
 if($('speak').checked)speechSynthesis.speak(new SpeechSynthesisUtterance(reply.textContent))
 }catch(e){reply.textContent=e.message}
 finally{busy=false}
}
$('ask').onsubmit=e=>{e.preventDefault();send($('msg').value)}
$('chips').onclick=e=>{if(e.target.tagName==='BUTTON')send(e.target.textContent)}
$('review').onclick=()=>send('preview')
const Voice=window.SpeechRecognition||window.webkitSpeechRecognition
$('mic').hidden=!Voice
$('mic').onclick=()=>{
 const v=new Voice()
 v.lang='en-IN'
 v.onresult=e=>{$('msg').value=e.results[0][0].transcript}
 v.start()
}
if(token)refresh().catch(()=>sessionStorage.removeItem('token'))
setInterval(()=>{if(token&&!$('shop').hidden)refresh().catch(()=>{})},5000)
