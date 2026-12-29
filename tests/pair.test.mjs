import test from 'node:test'
import assert from 'node:assert/strict'
import {setup,receive} from '../supabase/functions/sfp-test/pair.mjs'
import {handle} from '../supabase/functions/sfp-test/index.mjs'
const actor='lab:sample'
const token='9999912:'+('t'.repeat(32))
const env=k=>({SFP_TEST_BOT_TOKEN:token,SUPABASE_URL:'https://example.org'})[k]
const hook='https://example.org/functions/v1/sfp-test/receive'
const me={id:9999912,is_bot:true,username:'SFP_Samarkand_V2_Test_bot',can_join_groups:true}
const base={paired:false,grouped:false}
const rpc=async()=>base
test('requires lab admin before reading Telegram configuration',async()=>{
 await assert.rejects(setup('tg:123:888',{action:'status'},env,rpc),/DENIED/)
 await assert.rejects(setup(actor,{action:'status'},()=>{throw Error()},async()=>({error:'DENIED'})),/DENIED/)
 assert.equal((await setup(actor,{action:'status'},()=>undefined,rpc)).phase,'missing')
 const r=await handle(new Request('https://example.org/setup',{method:'POST',body:'{}'}),env)
 assert.equal(r.status,401)
})
test('wrong bot is never modified and the token is not returned',async()=>{
 const seen=[]
 const r=await setup(actor,{action:'enable'},env,rpc,async(t,method)=>{seen.push(method);return {...me,username:'example_production_bot'}})
 assert.equal(r.phase,'wrong')
 assert.deepEqual(seen,['getMe'])
 assert.ok(!JSON.stringify(r).includes(token))
})
test('webhook switch guards against changes and preserves pending messages',async()=>{
 let url='https://example.org/old',state={...base},writes=0
 const call=async(t,method,data)=>{
  if(method==='getMe')return me
  if(method==='getWebhookInfo')return {url}
  assert.equal(method,'setWebhook');assert.equal(data.url,hook)
  assert.equal(data.drop_pending_updates,false)
  assert.equal(data.secret_token.length,64)
  url=data.url;writes++;return true
 }
 const db=async(_,q)=>{
  if(q.action==='arm'){assert.match(q.digest,/^[a-f0-9]{64}$/);state.bot=q.bot}
  if(q.action==='invite'){assert.match(q.hash,/^[a-f0-9]{64}$/);assert.ok(!q.code)}
  return state
 }
 const check=command=>setup(actor,command,env,db,call)
 const status=await check({action:'status'})
 assert.equal(status.phase,'switch')
 assert.ok(!JSON.stringify(status).includes(url))
 url='https://example.org/changed'
 await assert.rejects(check({action:'enable',proof:status.proof}),/CONFLICT/)
 assert.equal(writes,0)
 const fresh=await check({action:'status'})
 const r=await check({action:'enable',proof:fresh.proof})
 assert.equal(writes,1);assert.equal(r.phase,'ready')
 const invite=await check({action:'private'})
 assert.match(invite.code,/^p_[a-f0-9]{48}$/)
})
const from={id:871},timestamp=1798314430
const request=(msg,key='f'.repeat(64))=>new Request('https://example.org/receive',{method:'POST',headers:{'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':key},body:JSON.stringify({update_id:7,message:{from,date:timestamp,chat:{id:871,type:'private'},...msg}})})
test('private link, group link and report events are scoped and discarded when forwarded',async()=>{
 const calls=[]
 const db=async(actor,cmd)=>{assert.match(actor,/^hook:[a-f0-9]{64}$/);calls.push(cmd);return {linked:true,accepted:true}}
 await assert.rejects(receive(request({},''),db),/AUTH/)
 const privateLink={text:'/start p_'+'a'.repeat(48)}
 await receive(request({...privateLink,forward_origin:{}}),db)
 await receive(request({...privateLink,from:{is_bot:true,id:871}}),db)
 const group={text:'/start@SFP_Samarkand_V2_Test_bot g_'+'b'.repeat(48),chat:{id:-8,type:'group',title:'Working group'}}
 await receive(request(group),db)
 assert.equal(calls.length,0)
 assert.equal((await receive(request(privateLink),db)).chat_id,'871')
 assert.equal(calls[0].purpose,'private')
 assert.ok(!JSON.stringify(calls[0]).includes(privateLink.text))
 group.chat.title='SFP TEST'
 assert.deepEqual(await receive(request(group),db),{ok:true})
 assert.equal(calls[1].purpose,'group')
 await receive(request({text:'ЕСС 20 МИТ 4 ЕА — Часы 6:30'}),db)
 const report={...group,text:'/report@SFP_Samarkand_V2_Test_bot ECC 4 MEET 2 EA 0 Часы 6'}
 assert.deepEqual(await receive(request(report),db),{ok:true})
 assert.equal(calls[2].event.values.h,6.5)
 assert.equal(calls[3].event.values.ecc,4)
 assert.equal(calls[3].room,'-8')
 assert.equal(calls[3].sender,'871')
})
test('server-only Vault fallback runs only after owner verification and respects rotation',async()=>{
 let reads=0
 const readSecret=async owner=>{assert.equal(owner,actor);reads++;return token}
 const get=key=>key==='SUPABASE_URL'?env(key):undefined
 const state={...base,bot:String(me.id)}
 const api=async(t,method)=>{assert.equal(t,token);return method==='getMe'?me:{url:hook}}
 const check=(e,db)=>setup(actor,{action:'status'},e,db,api,readSecret)
 await assert.rejects(check(get,async()=>({error:'DENIED'})),/DENIED/)
 assert.equal(reads,0)
 const r=await check(get,async()=>state)
 assert.equal(r.phase,'ready')
 assert.equal(reads,1)
 assert.ok(!JSON.stringify(r).includes(token))
 assert.equal((await check(env,async()=>state)).phase,'ready')
 assert.equal(reads,1)
 await assert.rejects(setup(actor,{action:'key'},get,async()=>state,api,readSecret),/INVALID/)
 assert.equal(reads,1)
})
test('TEST reports from a group switch dates at 01:00 Samarkand across a year boundary',async()=>{
 const calls=[]
 const db=async(_,cmd)=>{calls.push(cmd);return {accepted:true}}
 const start=Date.parse('2027-01-01T01:00:00+05:00')/1000
 for(const date of [start-1,start]){
  const group={date,chat:{id:-77,type:'group',title:'SFP TEST'},text:'/report@SFP_Samarkand_V2_Test_bot ECC 20 MEET 4 EA 1 Часы 6:30'}
  assert.deepEqual(await receive(request(group),db),{ok:true})
 }
 assert.deepEqual(calls.map(v=>v.event.month),['2026-12','2027-01'])
 assert.ok(calls.every(v=>v.event.values.h===6.5))
})
test('bare report opens a selective reply only for a verified group request',async()=>{
 const cmd={text:'/report@SFP_Samarkand_V2_Test_bot',message_id:90,chat:{id:-8,type:'group',title:'SFP TEST'}}
 let article
 const prompt=await receive(request(cmd),async(_,value)=>{article=value;return {allowed:true}})
 assert.deepEqual(article,{action:'prompt',sender:'871',room:'-8',update:'7',timestamp})
 assert.equal(prompt.method,'sendMessage')
 assert.deepEqual(prompt.reply_parameters,{message_id:90})
 assert.equal(prompt.reply_markup.selective,true)
 assert.equal(prompt.reply_markup.force_reply,true)
 assert.equal(prompt.chat_id,'-8')
 assert.ok(!/T01|871|https/.test(JSON.stringify(prompt)))
 assert.deepEqual(await receive(request({...cmd,text:'/report'}),async()=>({allowed:false})),{ok:true})
 const unexpected=()=>assert.fail('No database calls expected')
 for(const variant of [{text:'/report@otherbot ECC 5 EA 1'},{forward_origin:{}},{sender_chat:{}},{message_id:0},{chat:{id:-2,title:'Other',type:'group'}}]){
  assert.deepEqual(await receive(request({...cmd,...variant}),unexpected),{ok:true})
 }
})
test('plain reply from TEST group reaches normal daily report parser without a public response',async()=>{
 const msg={text:'ECC 25\nMEET 5\nEA 2\nЧасы 7',message_id:91,reply_to_message:{message_id:90,from:{is_bot:true}},chat:{id:-8,type:'group',title:'SFP TEST'}}
 let received
 const result=await receive(request(msg),async(_,value)=>{received=value;return {accepted:true}})
 assert.equal(received.action,'event')
 assert.equal(received.room,'-8')
 assert.deepEqual(received.event.values,{ecc:25,meet:5,ea:2,h:7})
 assert.deepEqual(result,{ok:true})
})
test('ordinary group report carries a distinct marker, without text, only for full standalone input',async()=>{
 const chat={id:-8,type:'group',title:'SFP TEST'}
 const text='ECC 30\nMEET 6\nEA 3\nЧасы 7:30'
 const collect=async(extra={},edit=false)=>{
  const r=request({chat,text,...extra})
  const {message}=await r.json()
  const input=new Request('https://example.org/receive',{method:'POST',headers:r.headers,body:JSON.stringify({update_id:55,[edit?'edited_message':'message']:message})})
  let item
  const response=await receive(input,async(_,q)=>{item=q;return {accepted:true}})
  assert.deepEqual(response,{ok:true})
  return item
 }
 const plain=await collect()
 assert.equal(plain.standalone,true)
 assert.deepEqual(plain.event.values,{ecc:30,meet:6,ea:3,h:7.5})
 assert.ok(!JSON.stringify(plain).includes('ECC'))
 for(const changes of [{reply_to_message:{message_id:11}},{text:'/report@SFP_Samarkand_V2_Test_bot '+text},{text:'ECC 10 MEET 7'},{text:'@Someone '+text},{entities:[{type:'mention'}]}]){
   assert.equal((await collect(changes)).standalone,false)
 }
 assert.equal((await collect({edit_date:timestamp+10},true)).standalone,false)
 for(const changes of [{text:'План на завтра '+text},{text:'Пример: '+text},{text:text+'?'},{forward_origin:{}},{from:{is_bot:true,id:77}},{via_bot:{id:77}},{chat:{...chat,title:'Чужая группа'}}]){
   assert.equal(await collect(changes),undefined)
 }
})
test('owner sees the last plain report separately, without chat or account ids',async()=>{
 const state={paired:true,grouped:true,bot:String(me.id),room:'-888',account:'67890',lastGroupReport:'2026-12-27T07:04:41Z',lastPlainReport:null}
 const read=()=>setup(actor,{action:'status'},env,async()=>state,async(t,method)=>method==='getMe'?{...me,can_read_all_group_messages:true}:{url:hook})
 const initial=await read()
 assert.equal(initial.readAll,true)
 assert.equal(initial.lastPlainReport,null)
 assert.ok(!('room' in initial)&&!('account' in initial))
 state.lastPlainReport='2026-12-27T07:14:30Z'
 assert.equal((await read()).lastPlainReport,state.lastPlainReport)
})
test('admin issues per-profile tickets only for a paired group and returns safe metadata',async()=>{
 const calls=[]
 const state={bot:String(me.id),grouped:true,paired:true,peers:[{profile:'T02',account:'sensitive',status:'invited'}]}
 const access=cmd=>setup(actor,cmd,env,async(_,q)=>{calls.push(q);return state},async(t,m)=>m==='getMe'?me:{url:hook})
 for(const profile of ['T01','T05','ADMIN',null,['T02']])await assert.rejects(access({action:'peer',profile}),/INVALID/)
 const result=await access({action:'peer',profile:'T02'})
 assert.match(result.code,/^s_[0-9a-f]{48}$/)
 assert.equal(result.profile,'T02')
 assert.match(calls.at(-1).hash,/^[0-9a-f]{64}$/)
 assert.equal(calls.at(-1).profile,'T02')
 assert.ok(!JSON.stringify(calls).includes(result.code))
 assert.ok(!JSON.stringify(result).includes('sensitive'))
 await access({action:'dropPeer',profile:'T02'})
 assert.deepEqual(calls.at(-1),{action:'dropPeer',profile:'T02'})
 state.grouped=false
 await assert.rejects(access({action:'peer',profile:'T02'}),/CONFLICT/)
})
test('extra profiles redeem privately and get no coordinator links or T01 attribution',async()=>{
 const text='/start s_'+'e'.repeat(48)
 const claims=[]
 const db=async(_,q)=>{claims.push(q);return {linked:true,profile:'T02'}}
 const group={chat:{type:'group',title:'SFP TEST',id:-40}}
 assert.deepEqual(await receive(request({text,...group}),db),{ok:true})
 assert.deepEqual(await receive(request({text,forward_origin:{}}),db),{ok:true})
 assert.equal(claims.length,0)
 const msg=await receive(request({text}),db)
 assert.equal(claims[0].purpose,'peer')
 assert.equal(claims[0].room,claims[0].sender)
 assert.ok(!JSON.stringify(claims).includes(text))
 assert.match(msg.text,/T02/)
 assert.doesNotMatch(JSON.stringify(msg),/T01|https|reply_markup/)
 const denied=await receive(request({text}),async()=>({error:'DENIED'}))
 assert.doesNotMatch(denied.text,/T02|зарезервирован/)
 const saved=await receive(request({text:'ECC 12 MEET 3 EA 1 Часы 5:30'}),async()=>({accepted:true,profile:'T02'}))
 assert.doesNotMatch(saved.text,/T01/)
})
test('simultaneous reports retain the Telegram sender even if the text names the other profile',async()=>{
 const bySender=new Map()
 const once=async (id,update_id,text)=>{
  const message={chat:{id:-8,type:'group',title:'SFP TEST'},from:{id},date:timestamp,text}
  const r=new Request('https://example.org/receive',{method:'POST',headers:request({}).headers,body:JSON.stringify({update_id,message})})
  return receive(r,async(_,cmd)=>{
   await new Promise(resolve=>setTimeout(resolve,id===101?10:0))
   assert.equal(cmd.profile,undefined)
   assert.equal(cmd.room,'-8')
   assert.equal(cmd.update,String(update_id))
   bySender.set(cmd.sender,cmd.event.values)
   return {accepted:true}
  })
 }
 await Promise.all([once(101,81,'T02 ECC 30 MEET 6 EA 3 Часы 7:30'),once(102,82,'T01 ECC 12 MEET 3 EA 1 Часы 5:30')])
 assert.deepEqual(bySender.get('101'),{ecc:30,meet:6,ea:3,h:7.5})
 assert.deepEqual(bySender.get('102'),{ecc:12,meet:3,ea:1,h:5.5})
})

test('approval requires the exact dynamic profile and a valid private claim',async()=>{
 const state={bot:String(me.id),grouped:true,paired:true,peers:[{profile:'T15',status:'approval',account:'private'}]}
 const calls=[]
 const call=command=>setup(actor,command,env,async(_,q)=>{calls.push(q);return state},async(t,m)=>m==='getMe'?me:{url:hook})
 await assert.rejects(call({action:'approvePeer',profile:'T16',ticket:'1234abcd'}),/INVALID/)
 await assert.rejects(call({action:'approvePeer',profile:'T15',ticket:'bad'}),/INVALID/)
 const r=await call({action:'approvePeer',profile:'T15',ticket:'1234abcd'})
 assert.deepEqual(calls.at(-1),{action:'approvePeer',profile:'T15',ticket:'1234abcd'})
 assert.equal(r.peers.length,1)
 assert.doesNotMatch(JSON.stringify(r),/1234abcd|private/)
})
