const encoder=new TextEncoder()
const telegramPublicKey='e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d'
export async function telegram(raw,botId,now=Date.now(),keyHex=telegramPublicKey) {
  if(!/^\d{5,15}$/.test(botId)||!raw||raw.length>8192)throw Error('AUTH')
  const p=new URLSearchParams(raw)
  if(new Set(p.keys()).size!==Array.from(p).length||[...p].some(([k,v])=>!/^[a-z0-9_]+$/.test(k)||/[\n\r]/.test(v)))throw Error('AUTH')
  const stamp=p.get('auth_date'),sig=p.get('signature')
  if(!/^\d{10}$/.test(stamp||'')||now/1000-Number(stamp)>600||Number(stamp)>now/1000+60||!/^[a-zA-Z0-9_-]{86}={0,2}$/.test(sig||''))throw Error('AUTH')
  p.delete('hash');p.delete('signature');p.sort()
  const input=botId+':WebAppData\n'+Array.from(p,([k,v])=>k+'='+v).join('\n')
  const bytes=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))
  const key=await crypto.subtle.importKey('raw',Uint8Array.from(keyHex.match(/../g),x=>parseInt(x,16)),{name:'Ed25519'},false,['verify'])
  if(!await crypto.subtle.verify('Ed25519',key,bytes(sig),encoder.encode(input)))throw Error('AUTH')
  const user=JSON.parse(p.get('user')||'null')
  if(!Number.isSafeInteger(user?.id)||user.id<=0||user.is_bot)throw Error('AUTH')
  return 'tg:'+botId+':'+user.id
}


const ui='https://sfp-samarkand-telegram-test.shaxan-1312.chatgpt.site'
export async function handle(req,db){
 const headers={'Cache-Control':'private, no-store','Vary':'Origin','X-Content-Type-Options':'nosniff'}
 const out=(status,obj)=>Response.json(obj||{ok:false},{status,headers})
 const origin=req.headers.get('origin')
 if(origin!==ui)return out(403)
 if(origin){
  headers['Access-Control-Allow-Origin']=origin
  headers['Access-Control-Allow-Methods']='POST,OPTIONS'
  headers['Access-Control-Allow-Headers']='content-type,x-sfp-init'
 }
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers})
 if(req.method!=='POST')return out(405)
 const init=req.headers.get('x-sfp-init')
 if(!init||init.length>8192)return out(401)
 if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''))return out(415)
 let input
 try{
  const reader=req.body.getReader(),decoder=new TextDecoder()
  let size=0,body=''
  for(;;){
   const {done,value}=await reader.read()
   if(done)break
   size+=value.length
   if(size>24576){await reader.cancel();return out(413)}
   body+=decoder.decode(value,{stream:true})
  }
  input=JSON.parse(body+decoder.decode())
  const fields={plans:['rows'],thresholds:['rows'],official:['date','rows'],add:['name','team','grade'],archive:['code'],restore:['code']}
  const write=input&&Object.hasOwn(input,'kind')
  if(write&&(typeof input.kind!=='string'||!Object.hasOwn(fields,input.kind)||!Number.isSafeInteger(input.rev)||input.rev<1))return out(400)
  const allowed=write?['month','kind','rev',...fields[input.kind]]:['month','date']
  if(!input||Object.keys(input).some(k=>!allowed.includes(k))||
    typeof input.month!=='string'||!/^20\d{2}-(0[1-9]|1[012])$/.test(input.month))return out(400)
  if('date' in input&&(typeof input.date!=='string'||input.date.slice(0,7)!==input.month||
    !/^20\d\d-\d\d-\d\d$/.test(input.date)||new Date(input.date).toISOString().slice(0,10)!==input.date))return out(400)
 }catch{return out(400)}
 try{
  const bot=await db.bot()
  if(!bot)return out(503)
  let actor
  try{actor=(await telegram(init,bot)).split(':')[2]}catch{return out(401)}
  if(input.kind){
   const answer=await db.save(actor,input)
   if(!answer)return out(403)
   if(answer.ok===true)return out(200,{ok:true,rev:answer.rev})
   if(answer.error==='stale')return out(409,{ok:false,error:'stale'})
   return out(422,{ok:false,error:answer.error==='duplicate'?'duplicate':'invalid'})
  }
  const data=await db.read(actor,input.month+'-01',input.date??null)
  if(data?.role!=='ADMIN'||data?.line?.role!=='ADMIN'||data.month!==input.month||
    !Array.isArray(data.cards)||!Array.isArray(data.line.staff)||!data.extra)return out(403)
  return out(200,{...data,ok:true})
 }catch{return out(503)}
}
