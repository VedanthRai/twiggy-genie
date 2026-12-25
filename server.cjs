const express=require('express')
const {z}=require('zod')
const crypto=require('node:crypto')
const fs=require('node:fs')
const {McpServer}=require('@modelcontextprotocol/sdk/server/mcp.js')
const {StreamableHTTPServerTransport}=require('@modelcontextprotocol/sdk/server/streamableHttp.js')
const restaurants=require('./twiggy_genie_v1/restaurants.json')
const dishes=require('./twiggy_genie_v1/dishes.json')
const app=express()
app.set('trust proxy',1)
app.use(express.json({limit:'16kb'}))
app.use(express.static('public'))
const pool=process.env.DATABASE_URL && new (require('pg').Pool)()
const id=()=>crypto.randomBytes(32).toString('hex')
const hash=s=>crypto.createHash('sha256').update(s).digest('hex')
const file=process.env.DATA_FILE||'users.json'
const users=!pool && fs.existsSync(file)?JSON.parse(fs.readFileSync(file)): {}
async function save(u){
 if(pool) await pool.query('INSERT INTO accounts(key,data) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET data=$2',[u.key,u])
 else{
 users[u.key]=u
 fs.writeFileSync(file+'.tmp',JSON.stringify(users))
 fs.renameSync(file+'.tmp',file)
 }
}
const read=async key=>pool?(await pool.query('SELECT data FROM accounts WHERE key=$1',[key])).rows[0]?.data:users[key]
const str=z.string().trim().min(1).max(120)
const money=z.number().int().positive().max(100000)
const cities=[...new Set(restaurants.map(r=>r.city))]
const profile=z.object({city:z.enum(cities),diet:z.enum(['veg','jain','eggetarian','nonveg']),budget:money.default(500),address:str.default('City centre'),allergens:z.array(str).default([])})
const credentials=z.object({email:z.string().email().toLowerCase(),password:z.string().min(8).max(128)})
const check=(ok,message)=>{if(!ok)throw Error(message)}
app.use('/api/auth',require('express-rate-limit').rateLimit({limit:30,windowMs:60000}))
app.post(['/api/eval/token','/api/auth/signup','/api/auth/login'],async(req,res)=>{
 const guest=req.path.includes('eval')
 const {email,password}=guest?{}:credentials.parse(req.body)
 const key=guest?id():hash(email)
 let u=await read(key)
 const salt=u?.salt||id()
 const digest=guest?'':crypto.scryptSync(password,salt,64).toString('hex')
 if(req.path.endsWith('login'))check(u&&crypto.timingSafeEqual(Buffer.from(u.digest),Buffer.from(digest)),'Invalid login')
 else{
 check(!u,'Account exists')
 u={key,salt,digest,profile:profile.parse(req.body),cart:[],orders:[],sessions:[]}
 }
 const token=key+'.'+id()
 u.sessions=[hash(token),...u.sessions.slice(0,4)]
 await save(u)
 res.json({token})
})
const stages=['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED']
function status(o){return o.cancelled?'CANCELLED':stages[Math.min(4,Math.floor((Date.now()-o.time)/30000))]}
const dish=k=>dishes.find(d=>d.id===k)
const restaurant=k=>restaurants.find(r=>r.id===k)
function eta(r,d){
 const group=restaurants.filter(x=>x.city===r.city)
 const mean=k=>group.reduce((s,x)=>s+x[k],0)/group.length
 return d.prep_minutes+Math.ceil(222*Math.hypot(r.lat-mean('lat'),(r.lng-mean('lng'))*.94))
}
function normalize(a){return a.toLowerCase().replace(/[ -]/g,'_').replace(/s$/,'').replace(/^milk$/,'dairy')}
function safe(d,p){
 return (p.diet==='nonveg'||d.veg_type==='veg'||p.diet==='eggetarian'&&d.veg_type==='egg') &&
 (p.diet!=='jain'||d.jain_friendly)&&!p.allergens.some(a=>d.allergens.includes(normalize(a))||normalize(a)==='nut'&&d.allergens.some(x=>x.includes('nut')))
}
const filters={query:str.optional(),cuisine:str.optional(),veg:z.boolean().optional(),max_price:money.optional(),min_rating:z.number().optional(),max_eta:money.optional(),max_spice:z.number().optional(),min_spice:z.number().optional(),exclude:z.array(str).optional()}
const schemas={
 search_restaurants:filters,get_menu:{...filters,restaurant_id:str},
 add_to_cart:{dish_id:str,quantity:z.number().int().min(0).max(99).default(1),replace_cart:z.boolean().default(false),replace_dish_id:str.optional()},
 view_cart:{},preview_order:{},place_order:{confirmation_id:str,confirm_high_value:z.boolean().optional()},track_order:{order_id:str.optional()},cancel_order:{order_id:str}
}
const line=z.object({dish_id:str,name:str,quantity:money,price:money})
const cartSchema={items:z.array(line),total:z.number(),budget:money}
const orderSchema={...cartSchema,order_id:str,status:str}
const outputs={
 search_restaurants:{restaurants:z.array(z.object({id:str,name:str,rating:z.number(),cuisine:str,eta:z.number(),price:money}))},
 get_menu:{dishes:z.array(z.object({id:str,name:str,price:money,eta:money,veg_type:str,allergens:z.array(str),rating:z.number(),spice_level:z.number(),jain_friendly:z.boolean()}))},
 add_to_cart:cartSchema,view_cart:cartSchema,preview_order:{...cartSchema,confirmation_id:str,requires_second_confirmation:z.boolean()},place_order:orderSchema,track_order:orderSchema,cancel_order:orderSchema
}
function execute(u,name,input){
 const a=z.object(schemas[name]).strict().parse(input)
 const p=u.profile
 const total=items=>items.reduce((s,i)=>s+i.price*i.quantity,0)
 const cart=()=>({items:u.cart,total:total(u.cart),budget:p.budget})
 const matches=(r,d)=>safe(d,{...p,allergens:p.allergens.concat(a.exclude||[])})&&(!a.veg||d.veg_type==='veg')&&
 (!a.query||[r.name,d.name,r.cuisine].some(s=>s.toLowerCase().includes(a.query.toLowerCase())))&&
 d.price<=Math.min(a.max_price||Infinity,p.budget)&&eta(r,d)<=(a.max_eta||Infinity)&&d.spice_level<=(a.max_spice??5)&&d.spice_level>=(a.min_spice??0)
 if(name==='search_restaurants'||name==='get_menu'){
 const results=[]
 for(const r of restaurants){
 if(r.city!==p.city||!r.is_open||a.restaurant_id&&r.id!==a.restaurant_id||r.rating<(a.min_rating||0)||a.cuisine&&!r.cuisine.toLowerCase().includes(a.cuisine.toLowerCase()))continue
 const menu=dishes.filter(d=>d.restaurant_id===r.id&&matches(r,d))
 if(a.restaurant_id)return {dishes:menu.map(d=>({...d,eta:eta(r,d)}))}
 if(menu.length)results.push({id:r.id,name:r.name,cuisine:r.cuisine,rating:r.rating,price:Math.min(...menu.map(d=>d.price)),eta:Math.min(...menu.map(d=>eta(r,d)))})
 }
 return a.restaurant_id?{dishes:[]}:{restaurants:results.sort((x,y)=>y.rating-x.rating)}
 }
 if(name==='view_cart')return cart()
 if(name==='add_to_cart'){
 const d=dish(a.dish_id)
 const items=a.replace_cart?[]:u.cart.filter(i=>i.dish_id!==a.replace_dish_id)
 check(d&&safe(d,p)&&restaurant(d.restaurant_id).is_open&&restaurant(d.restaurant_id).city===p.city,'Unavailable or conflicts with profile')
 check(items.every(i=>dish(i.dish_id).restaurant_id===d.restaurant_id),'One restaurant per cart')
 const quantity=a.quantity+(a.replace_dish_id?0:items.find(i=>i.dish_id===d.id)?.quantity||0)
 const next=items.filter(i=>i.dish_id!==d.id)
 if(quantity)next.push({dish_id:d.id,name:d.name,price:d.price,quantity})
 check(total(next)<=p.budget,'Above your ₹'+p.budget+' budget. Change your budget explicitly first.')
 u.cart=next
 delete u.preview
 return cart()
 }
 if(name==='preview_order'||name==='place_order'){
 check(u.cart.length&&total(u.cart)<=p.budget&&u.cart.every(i=>safe(dish(i.dish_id),p)&&restaurant(dish(i.dish_id).restaurant_id).is_open),'No eligible cart')
 if(name==='preview_order'){
 u.preview={confirmation_id:id(),expires:Date.now()+300000}
 return {...cart(),confirmation_id:u.preview.confirmation_id,requires_second_confirmation:total(u.cart)>2000}
 }
 check(u.preview?.confirmation_id===a.confirmation_id&&u.preview.expires>Date.now(),'Preview again')
 if(total(u.cart)>2000&&!u.preview.warned){
 u.preview.warned=true
 return {error:'Above ₹2,000. Confirm again with confirm_high_value=true'}
 }
 check(total(u.cart)<=2000||a.confirm_high_value,'Confirm high value again')
 u.orders.unshift({...cart(),time:Date.now(),order_id:id().slice(0,12)})
 u.cart=[]
 delete u.preview
 }
 const o=a.order_id?u.orders.find(x=>x.order_id===a.order_id):u.orders[0]
 check(o,'No matching order')
 if(name==='cancel_order'){
 check(['PLACED','ACCEPTED'].includes(status(o)),'Cancellation window closed')
 o.cancelled=true
 }
 return {...o,status:status(o)}
}
function chat(u,message,call){
 const t=message.trim().toLowerCase()
 const cart=call('view_cart',{})
 const last=cart.items.at(-1)
 const preview=()=>{
 const p=call('preview_order',{})
 u.pending=p.confirmation_id
 return p.items.map(i=>i.quantity+' × '+i.name+' ₹'+i.quantity*i.price).join(', ')+' • ₹'+p.total+'. Place this order? Reply yes.'
 }
 if(/^(yes|haan|confirm)[.!]?$/.test(t)&&u.pending){
 const o=call('place_order',{confirmation_id:u.pending,confirm_high_value:!!u.again})
 if(o.error){u.again=true;return '₹'+cart.total+' exceeds ₹2,000. Confirm again with yes?'}
 delete u.pending
 return 'Order '+o.order_id+' placed for ₹'+o.total+'.'
 }
 delete u.pending
 delete u.again
 if(/track|status|cancel/.test(t)){
 const o=call('track_order',{})
 return t.includes('cancel')?call('cancel_order',{order_id:o.order_id}).status:o.status
 }
 if(/cart|checkout|preview/.test(t)&&last)return preview()
 const quantity=Number(t.match(/\b(\d+)\s+(?!min)/)?.[1]||(/two|do plate/.test(t)?2:1))
 if(/make it|^two$/.test(t)){
 if(!last)return 'Which dish should I make two of?'
 call('add_to_cart',{dish_id:last.dish_id,replace_dish_id:last.dish_id,quantity})
 return preview()
 }
 if(t.includes('usual')&&u.orders.length){
 const i=u.orders.find(o=>!o.cancelled)?.items[0]
 if(i){call('add_to_cart',{dish_id:i.dish_id,quantity:i.quantity,replace_cart:true});return preview()}
 }
 const swap=/swap|less spicy|milder/.test(t)
 if(swap&&!last)return 'Which dish would you like to replace?'
 if(/something nice|^(hi|hello|yes|no|order|food)$/.test(t))return 'What dish or cuisine would you like?'
 const filters={max_price:Math.floor(Math.min(u.profile.budget,Number(t.match(/(?:under|below|₹)\s*(\d+)/)?.[1]||Infinity))/quantity),
 max_eta:Number(t.match(/(\d+)\s*min/)?.[1])||undefined,
 min_spice:!swap&&/spicy|teekha/.test(t)?3:undefined,max_spice:swap?dish(last.dish_id).spice_level-1:undefined,
 veg:/vegetarian|\bveg\b/.test(t)||undefined,
 exclude:['peanut','dairy','egg','soy','gluten','shellfish','tree_nut'].filter(x=>new RegExp('(no |without |allergic to )'+x+'|'+x+'[- ]free').test(t))}
 const named=t.match(/from (.+?)(?:,|$)/)?.[1]
 if(named&&!restaurants.some(r=>r.name.toLowerCase()===named))return 'I cannot find that restaurant. Which one did you mean?'
 const words=t.replace(/biryanis/,'biryani').split(/[^a-z]+/).filter(w=>w.length>2&&dishes.some(d=>d.name.toLowerCase().split(' ').includes(w))&&!['egg','rice','peanuts','dairy','light','vegetarian','gluten','free','soy','under','spicy','something','order','food','dinner','lunch'].includes(w))
 if(t.includes('egg fried rice'))words.push('egg','rice')
 const query=named||(!swap&&words.length?words.join(' '):undefined)
 if(!query&&!swap&&!/spicy|teekha|lunch|dinner|jain|chinese|dessert|breakfast|food/.test(t))return 'What dish or cuisine would you like?'
 if(t.includes('chinese'))filters.cuisine='Chinese'
 if(t.includes('dessert'))filters.cuisine='Dessert'
 const list=call('search_restaurants',{...filters,query}).restaurants
 for(const r of list){
 const d=call('get_menu',{...filters,query,restaurant_id:r.id}).dishes.sort((a,b)=>b.rating-a.rating)[0]
 if(!d)continue
 call('add_to_cart',{dish_id:d.id,quantity:swap?last.quantity:quantity,replace_cart:!swap,replace_dish_id:swap?last.dish_id:undefined})
 return r.name+' · '+d.eta+' min · '+preview()
 }
 return 'No safe match within ₹'+u.profile.budget+' for that request. Would you like another dish?'
}
let queue=Promise.resolve()
function run(token,fn){
 const task=queue.then(async()=>{
 const u=await read(token.split('.')[0])
 check(u?.sessions.includes(hash(token)),'Unauthorized')
 const copy=structuredClone(u)
 const result=fn(copy)
 if(JSON.stringify(copy)!==JSON.stringify(u))await save(copy)
 return result
 })
 queue=task.catch(()=>{})
 return task
}
app.use(async(req,res,next)=>{
 req.token=req.headers.authorization?.replace(/^Bearer /,'')||''
 if(!/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(req.token)||!(await read(req.token.split('.')[0]))?.sessions.includes(hash(req.token)))return res.sendStatus(401)
 next()
})
app.get('/mcp',(req,res)=>res.sendStatus(405))
app.post('/mcp',async(req,res)=>{
 const server=new McpServer({name:'twiggy',version:'1.0.0'})
 for(const [name,inputSchema] of Object.entries(schemas)){
 server.registerTool(name,{description:name==='add_to_cart'?'Increment quantity, zero removes. replace_dish_id sets absolute quantity.':name==='place_order'?'Only after user approval. Ask again above 2000.':name.replaceAll('_',' '),inputSchema,outputSchema:outputs[name]},async args=>{
 try{
 const data=await run(req.token,u=>execute(u,name,args))
 return {structuredContent:data.error?undefined:data,isError:!!data.error,content:[{type:'text',text:JSON.stringify(data)}]}
 }catch(e){return {isError:true,content:[{type:'text',text:e.message}]}}
 })
 }
 const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true})
 res.on('close',()=>server.close())
 await server.connect(transport)
 await transport.handleRequest(req,res,req.body)
})
app.get('/api/state',async(req,res)=>res.json(await run(req.token,u=>({profile:u.profile,cart:execute(u,'view_cart',{}),order:u.orders.length?execute(u,'track_order',{}):null}))))
app.post('/api/tools/:name',async(req,res)=>res.json(await run(req.token,u=>execute(u,req.params.name,req.body))))
app.post('/api/chat',async(req,res)=>{
 res.type('application/x-ndjson')
 const send=data=>res.write(JSON.stringify(data)+'\n')
 try{
 const reply=await run(req.token,u=>chat(u,str.parse(req.body.message),(name,args)=>{
 send({tool:name})
 return execute(u,name,args)
 }))
 for(const word of reply.split(' ')){
 send({word:word+' '})
 if(!process.env.FAST)await new Promise(resolve=>setTimeout(resolve,28))
 }
 }catch(e){send({word:e.message})}
 res.end()
})
app.use((e,req,res,next)=>res.status(400).json({error:e instanceof z.ZodError?'Check your input':e.message}))
async function start(){
 if(pool)await pool.query('CREATE TABLE IF NOT EXISTS accounts(key text PRIMARY KEY,data jsonb NOT NULL)')
 app.listen(process.env.PORT||3000,()=>console.log('Ready'))
}
start()

