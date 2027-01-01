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

import { parseReport } from './parser.mjs'
export function report(u){
 const m=u?.edited_message??u?.message
 if(!m||u.edited_message&&u.message||m.sender_chat||m.forward_origin||m.forward_date||m.is_automatic_forward||m.from?.is_bot!==false)return null
 if(!['group','supergroup'].includes(m.chat?.type)||!Number.isSafeInteger(m.chat.id)||m.chat.id>=0)return null
 if(![m.from.id,m.message_id,m.date,m.edit_date??m.date].every(n=>Number.isSafeInteger(n)&&n>0)||!Number.isSafeInteger(u.update_id)||u.update_id<0)return null
 if(m.date>4102444800||(m.edit_date??m.date)>4102444800)return null
 let s=m.text??m.caption
 if(typeof s!=='string'||s.length>4096)return null
 if(s.startsWith('/')){
   if(!/^\/report(?:@SFP_Samarkand_KPI_bot)?\s/i.test(s))return null
   s=s.replace(/^\/report(?:@SFP_Samarkand_KPI_bot)?\s+/i,'')
 }
 try{
   const v=parseReport(s)
   if(Object.keys(v).length<2)return null
   return [String(m.from.id),String(m.chat.id),u.update_id,m.message_id,m.date,m.edit_date??m.date,v.ecc??null,v.meet??null,v.ea??null,v.h??null]
 }catch{return null}
}
export async function handle(req,db){
 const result=(status,body={})=>Response.json(body,{status,headers:{'cache-control':'no-store'}})
 if(req.method!=='POST')return result(405)
 const endpoint=new URL(req.url).pathname.split('/').pop()
 if(!['month','report'].includes(endpoint))return result(404)
 if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''))return result(415)
 const secret=req.headers.get('x-telegram-bot-api-secret-token')||''
 const init=req.headers.get('x-sfp-init')||''
 if(endpoint==='report'?!/^[0-9a-f]{64}$/.test(secret):!init||init.length>8192)return result(401)
 let data
 try{
   const reader=req.body.getReader(), decoder=new TextDecoder()
   let size=0,body=''
   for(;;){
     const {done,value}=await reader.read()
     if(done)break
     size+=value.length
     if(size>65536){await reader.cancel();return result(413)}
     body+=decoder.decode(value,{stream:true})
   }
   data=JSON.parse(body+decoder.decode())
 }catch{return result(400)}
 try{
   if(endpoint==='report'){
     if(!await db.check(secret))return result(403)
     const parsed=report(data)
     if(!parsed)return result(200)
     const state=await db.ingest(parsed)
     return result(state==='offline'?503:200)
   }
   if(typeof data?.month!=='string'||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(data.month)||Object.keys(data).length!==1)return result(400)
   const bot=await db.bot()
   if(!bot)return result(503)
   let actor
   try{actor=(await telegram(init,bot)).split(':')[2]}catch{return result(401)}
   const card=await db.month(actor,data.month+'-01')
   return card?result(200,card):result(403)
 }catch{return result(503)}
}
