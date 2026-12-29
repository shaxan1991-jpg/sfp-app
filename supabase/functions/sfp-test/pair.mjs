import {telegramCommand} from './activity.mjs'
const validPeer=v=>typeof v==='string'&&/^T(?:0[2-9]|[1-9][0-9]{1,3})$/.test(v)
const username='SFP_Samarkand_V2_Test_bot'
const hex=bytes=>Array.from(bytes,v=>v.toString(16).padStart(2,'0')).join('')
const random=n=>hex(crypto.getRandomValues(new Uint8Array(n)))
const hash=async value=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))))
const fail=message=>{throw Error(message)}
const assert=(ok,message='INVALID')=>{if(!ok)fail(message)}
async function api(token,method,params){
 const response=await fetch('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',redirect:'error',
   headers:{'Content-Type':'application/json'},body:JSON.stringify(params),signal:AbortSignal.timeout(5000)})
 if(!response.ok)fail(response.status===401||response.status===404?'TOKEN_INVALID':'TG_UNAVAILABLE')
 const body=await response.json()
 if(!body.ok)fail('TG_UNAVAILABLE')
 return body.result
}
export async function setup(actor,command,env,rpc,call=api,readSecret){
 assert(actor.startsWith('lab:'),'DENIED')
 const {action,proof,profile}=command
 assert(['status','enable','private','group','unlink','peer','dropPeer','approvePeer'].includes(action))
 const peer=action==='peer'||action==='dropPeer'||action==='approvePeer'
 if(peer)assert(validPeer(profile))
 if(action==='approvePeer')assert(typeof command.ticket==='string'&&/^[0-9a-f]{8}$/.test(command.ticket))
 const checked=async cmd=>{
  const r=await rpc(actor,cmd)
  if(r?.error)fail(r.error)
  assert(r&&typeof r.paired==='boolean','DENIED')
  return r
 }
 let state=await checked({action:'state'})
 if(action==='unlink')state=await checked({action:'unlink'})
 if(peer)assert(state.paired&&state.grouped,'CONFLICT')
 if(peer)assert(state.peers?.some(p=>p.profile===profile))
 if(action==='approvePeer')state=await checked({action,profile,ticket:command.ticket})
 if(action==='dropPeer')state=await checked({action,profile})
 const peers=()=>Array.isArray(state.peers)?state.peers.filter(p=>validPeer(p.profile)).map(p=>({
  profile:p.profile,status:p.status,expires:p.expires,lastReport:p.lastReport,
  lastGroupReport:p.lastGroupReport,lastPlainReport:p.lastPlainReport
 })):[]
 const result=(phase,extra={})=>({ok:true,role:'ADMIN',phase,paired:state.paired,grouped:state.grouped,lastReport:state.lastReport,
   lastGroupReport:state.lastGroupReport,lastPlainReport:state.lastPlainReport??null,peers:peers(),...extra})
 // Only consult the server's dedicated Vault fallback after checking owner access.
 const token=env('SFP_TEST_BOT_TOKEN')||await readSecret?.(actor)
 if(!token)return result('missing')
 if(!/^\d{5,15}:[\w-]{30,}$/.test(token))return result('invalid')
 let me,wh
 try{
   me=await call(token,'getMe',{})
   if(!me.is_bot||me.username?.toLowerCase()!==username.toLowerCase()||String(me.id)!==token.split(':')[0])return result('wrong')
   wh=await call(token,'getWebhookInfo',{})
 }catch(e){return result(e.message==='TOKEN_INVALID'?'invalid':'offline')}
 const bot=String(me.id)
 if((state.bot&&state.bot!==bot)||(env('SFP_TEST_BOT_ID')&&env('SFP_TEST_BOT_ID')!==bot))return result('wrong')
 const url=env('SUPABASE_URL')+'/functions/v1/sfp-test/receive'
 const fingerprint=await hash(bot+'|'+wh.url)
 const current=wh.url===url&&state.bot===bot
 const active=()=>result('ready',{groupAllowed:!!me.can_join_groups,readAll:!!me.can_read_all_group_messages,errors:!!wh.last_error_date&&Number(wh.last_error_date)>Date.now()/1000-300})
 if(action==='enable'){
   assert(!current&&proof===fingerprint,'CONFLICT')
   const secret=random(32)
   const set=await call(token,'setWebhook',{url,secret_token:secret,allowed_updates:['message','edited_message'],drop_pending_updates:false})
   assert(set===true,'TG_UNAVAILABLE')
   state=await checked({action:'arm',bot,digest:await hash(secret)})
   wh=await call(token,'getWebhookInfo',{})
   assert(wh.url===url,'TG_UNAVAILABLE')
   return active()
 }
 if(!current)return result(wh.url?'switch':'available',{proof:fingerprint})
 if(action==='peer'){
   const code='s_'+random(24)
   state=await checked({action,bot,profile,hash:await hash(code)})
   return {...active(),code,profile,expires:state.expires}
 }
 if(action==='private'||action==='group'){
   if(action==='group')assert(me.can_join_groups,'DENIED')
   const code=(action==='private'?'p_':'g_')+random(24)
   state=await checked({action:'invite',purpose:action,bot,hash:await hash(code)})
   return {...active(),code,expires:state.expires}
 }
 return active()
}

// Only the receiving endpoint accepts Telegram updates. Its secret is separate
// from the bot token, and the stored hash is compared inside the service RPC.
export async function receive(req,rpc){
 const secret=req.headers.get('x-telegram-bot-api-secret-token')||''
 assert(!req.headers.get('origin')&&/^[a-f0-9]{64}$/.test(secret),'AUTH')
 assert(req.headers.get('content-type')?.startsWith('application/json')&&Number(req.headers.get('content-length'))<=1000000)
 const body=await req.text()
 assert(body.length<=1000000)
 const update=JSON.parse(body),m=update.edited_message||update.message
 const ignore={ok:true}
 if(!m||m.from?.is_bot||m.sender_chat||m.forward_origin||m.forward_date||m.is_automatic_forward||
    !Number.isSafeInteger(m.from?.id)||m.from.id<1||!Number.isSafeInteger(m.chat?.id)||!Number.isSafeInteger(update.update_id))return ignore
 const sender=String(m.from.id),room=String(m.chat.id),dm=m.chat.type==='private'&&room===sender
 if(!dm&&(!['group','supergroup'].includes(m.chat.type)||m.chat.title?.trim().toUpperCase()!=='SFP TEST'))return ignore
 const actor='hook:'+await hash(secret)
 const match=typeof m.text==='string'&&m.text.trim().match(/^\/start(?:@SFP_Samarkand_V2_Test_bot)?\s+([pgs]_[a-f0-9]{48})$/i)
 if(match&&!update.edited_message){
   const code=match[1]
   if(dm===code.startsWith('g_'))return ignore
   const peer=code.startsWith('s_')
   const out=await rpc(actor,{action:'redeem',sender,room,purpose:peer?'peer':dm?'private':'group',hash:await hash(code)})
   if(peer){
     if(!out?.linked||!validPeer(out.profile))return {method:'sendMessage',chat_id:room,text:'Ссылка недоступна для этого аккаунта. Открой её с другого учебного аккаунта или попроси новую ссылку.'}
     if(typeof out.ticket==='string'&&/^[0-9a-f]{8}$/.test(out.ticket))return {method:'sendMessage',chat_id:room,text:'Профиль '+out.profile+'. Код заявки '+out.ticket+'. Назови его лично координатору в течение 10 минут. После подтверждения отправь полный отчёт в SFP TEST в течение 10 минут. Не публикуй код в группе.'}
     return {method:'sendMessage',chat_id:room,text:'Профиль '+out.profile+' зарезервирован на 10 минут. Отправь в группу SFP TEST обычное сообщение со своего аккаунта. Например,\n\nECC 12\nMEET 3\nEA 1\nЧасы 5:30\n\nПервый полный отчёт завершит подключение.'}
   }
   if(!out?.linked||!dm)return ignore
   return {method:'sendMessage',chat_id:room,text:'Тестовый профиль T01 подключён. Для проверки отправь учебный отчёт, например «ECC 20 MEET 4 EA 1 Часы 6:30».',reply_markup:{inline_keyboard:[[{text:'Открыть закрытый кабинет',url:'https://sfp-samarkand-lab.shaxan-1312.chatgpt.site/'}]]}}
 }
 // In privacy mode a direct reply to the bot can carry plain report text.
 // Only an explicit, standalone request from the bound member opens a reply.
 if(!dm&&typeof m.text==='string'&&m.text.trim().startsWith('/')){
   const text=m.text.trim()
   if(!/^\/report(?:@SFP_Samarkand_V2_Test_bot)?(?:\s|$)/i.test(text))return ignore
   if(!/\s/.test(text)){
     if(update.edited_message||!Number.isSafeInteger(m.message_id)||m.message_id<1||!Number.isSafeInteger(m.date))return ignore
     const out=await rpc(actor,{action:'prompt',sender,room,update:String(update.update_id),timestamp:m.date})
     if(out?.allowed!==true)return ignore
     return {method:'sendMessage',chat_id:room,reply_parameters:{message_id:m.message_id},
       text:'Ответь на это сообщение. Укажи ECC, MEET, EA и часы за день.',
       reply_markup:{force_reply:true,selective:true,input_field_placeholder:'ECC … MEET … EA … Часы …'}}
   }
 }
 const source=(m.text||m.caption||'').trim()
 const cmd=parseLabUpdate(update)
 if(!cmd)return ignore
 const groupText=!dm&&cmd.event==='report'&&!source.startsWith('/')&&!m.reply_to_message&&!m.external_reply
 // With full delivery enabled the group can also contain plans, questions and examples.
 if(groupText&&(m.via_bot||source.includes('?')||/(?:^|\s)(?:план(?:ы|ируем)?|пример|образец|завтра|прогноз|требуется)(?:$|[\s:,.!])/iu.test(source)))return ignore
 const entities=m.entities||m.caption_entities||[]
 const standalone=groupText&&!update.edited_message&&!m.quote&&!m.is_topic_message&&
   !entities.some(e=>['mention','text_mention','bot_command'].includes(e.type))&&!source.includes('@')&&
   ['ecc','meet','ea','h'].every(key=>Object.hasOwn(cmd.values,key))
 const out=await rpc(actor,{action:'event',sender,room,update:String(update.update_id),event:cmd,standalone})
 if(!dm||out.error==='DENIED'||out.error==='CONFLICT')return ignore
 if(out.error==='INVALID')return {method:'sendMessage',chat_id:room,text:'Проверь дату и наличие плана на месяц в тестовом кабинете.'}
 if(out.accepted&&cmd.event==='report'&&!update.edited_message)return {method:'sendMessage',chat_id:room,text:'Тестовое сообщение получено. Проверь итог или недостающие поля в своей учебной карточке.'}
 return ignore
}
function parseLabUpdate(update){
 const m=update.edited_message||update.message
 if(typeof m.text==='string')m.text=m.text.replace(/^\/report(?:@SFP_Samarkand_V2_Test_bot)?\s+/i,'Отчёт ')
 return telegramCommand(update)
}
