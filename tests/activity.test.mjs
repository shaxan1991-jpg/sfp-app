import assert from 'node:assert/strict'
import test from 'node:test'
import {parseReport,telegramEvent,pace,workDate} from '../supabase/functions/sfp-test/activity.mjs'
import {project,validate} from '../supabase/functions/sfp-test/engine.mjs'
import {handle} from '../supabase/functions/sfp-test/index.mjs'

const cmd={month:'2026-12',action:'dashboard'}
const message={chat:{type:'group',id:-123},from:{id:987},date:1798314400}
const update=(extra,edit=false)=>({update_id:100,[edit?'edited_message':'message']:{...message,...extra}})
const evt=(extra,edit=false)=>telegramEvent(update(extra,edit),'99999','-123')
test('report parser accepts mixed scripts, dashes, fractions and partial updates',()=>{
 assert.deepEqual(parseReport('ЕСС 20 МИТ 4 ЕА — Часы 6:30'),{ecc:20,meet:4,ea:0,h:6.5})
 assert.deepEqual(parseReport('итог: EСС — 10, Меет 2; Часы 6,25'),{ecc:10,meet:2,h:6.25})
 assert.deepEqual(parseReport('ECC 9 ECC 10 EA -'),{ecc:10,ea:0})
 assert.deepEqual(parseReport('Часы 6.5'),{h:6.5})
 for(const bad of ['Привет','EA -5','ECC 1.5','Часы 6:61','часы 24:01'])assert.throws(()=>parseReport(bad))
})
test('Samarkand workday rolls at 02:00, including a month boundary',()=>{
 assert.equal(workDate(Date.parse('2027-01-01T01:59:59+05:00')/1000),'2026-12-31')
 assert.equal(workDate(Date.parse('2027-01-01T02:00:00+05:00')/1000),'2027-01-01')
})
const unix=s=>Date.parse(s+'+05:00')/1000
test('Telegram reports have a one-hour midnight grace period in Samarkand',()=>{
 for(const [sent,expected] of [
  ['2026-12-31T23:59:59','2026-12-31'],['2027-01-01T00:00:00','2026-12-31'],
  ['2027-01-01T00:59:59','2026-12-31'],['2027-01-01T01:00:00','2027-01-01'],
  ['2027-01-01T01:59:59','2027-01-01'],['2027-01-01T02:00:00','2027-01-01'],
  ['2028-03-01T00:33:00','2028-02-29']
 ]){
  const date=unix(sent)
  assert.equal(workDate(date,'report'),expected)
  const {cmd}=evt({date,text:'ЕСС 20 МИТ 4 ЕА 1 Часы 6:30'})
  assert.equal(cmd.month,expected.slice(0,7))
 }
})
test('edits retain initial date and the report cutoff does not affect attendance',()=>{
 const date=unix('2027-01-01T00:50:00'),edit_date=unix('2027-01-01T01:10:00')
 const edited=evt({date,edit_date,text:'ЕСС 21'},true).cmd
 assert.equal(edited.timestamp,date)
 assert.equal(edited.updated,edit_date)
 assert.equal(edited.month,'2026-12')
 assert.equal(evt({date:edit_date,text:'ECC 20 MEET 4'}).cmd.month,'2027-01')
 for(const msg of [{text:'Закончил работу'},{location:{live_period:20}},{video_note:{}}]){
  assert.equal(evt({...msg,date:edit_date}).cmd.month,'2026-12')
 }
})
test('Telegram uses bound sender and configured chat, edits are cumulative',()=>{
 const r=evt({text:'ECC 20 MEET 4 EA 1 Часы 6:30'})
 assert.equal(r.principal,'tg:99999:987')
 assert.equal(r.cmd.values.h,6.5)
 assert.deepEqual(evt({text:'ЕА 2'},true).cmd.values,{ea:2})
 assert.equal(evt({text:'ЕА 2 ECC 5',forward_origin:{}}),null)
 assert.equal(evt({text:'ЕА 2 ECC 5',chat:{type:'group',id:-456}}),null)
 assert.equal(evt({text:'ЕА 2 ECC 5',from:{id:987,is_bot:true}}),null)
 assert.equal(evt({text:'Начала работу'}).cmd.event,'start')
 assert.equal(evt({text:'Смена локации'}).cmd.event,'move')
 assert.equal(evt({text:'Закончил работу'}).cmd.event,'stop')
})
test('location and media events keep neither coordinates nor file identifiers',()=>{
 for(const [msg,kind] of [[{location:{latitude:5.31,longitude:4.7}},'geo'],[{location:{latitude:5.31,live_period:60}},'live'],[{video_note:{file_id:'PRIVATE'}},'video']]){
  const e=evt(msg)
  assert.equal(e.cmd.event,kind)
  assert.doesNotMatch(JSON.stringify(e),/latitude|longitude|5\.31|PRIVATE/)
 }
})
test('webhook is inert without dedicated secret, only authenticated updates reach storage',async()=>{
 let calls=0
 const secret='t'.repeat(40)
 const env=k=>({SFP_TEST_BOT_ID:'99999',SFP_TEST_GROUP_ID:'-123',SFP_TEST_WEBHOOK_SECRET:secret})[k]
 const call=key=>handle(new Request('https://example.org/sfp-test/telegram',{method:'POST',headers:{'content-type':'application/json','x-telegram-bot-api-secret-token':key},body:JSON.stringify(update({text:'ЕСС 12 ЕА 2'}))}),env,async(subject,c)=>{calls++;assert.equal(subject,'tg:99999:987');assert.equal(c.action,'hook');return {accepted:true}})
 assert.equal((await call('wrong')).status,401)
 assert.equal(calls,0)
 assert.equal((await call(secret)).status,200)
 assert.equal(calls,1)
 assert.throws(()=>validate({...cmd,action:'hook'}))
})
test('remaining shifts use the higher of logged and reported hours, never both',()=>{
 const person={reports:[{date:'2026-12-24',source:'daily',h:2}]}
 const ops={schedule:[{date:'2026-12-24',h:6},{date:'2026-12-25',h:6}],visits:[{date:'2026-12-24',start:'2026-12-24T09:00:00Z',end:'2026-12-24T12:00:00Z'}]}
 const row={plan:{ecc:80,meet:20,ea:5,h:12},current:{ecc:70,meet:17,ea:5,h:4}}
 const d={today:'2026-12-24'}
 const p=pace(person,row,ops,d)
 assert.equal(p.shifts,2);assert.equal(p.hours,9);assert.equal(p.ecc.perHour,1.2)
 assert.equal(p.ea.perShift,0)
 assert.equal(pace(person,row,{},d).h.perHour,null)
 assert.equal(pace(person,{...row,cut:'2026-12-24'},ops,d).hours,6)
})
test('scope and format checks reject fake actions, files, invalid shift days',()=>{
 const uuid='00000000-0000-0000-0000-000000000000'
 for(const c of [{action:'mark',event:'geo',place:''},{action:'download',job:uuid,id:'T03'},{action:'attach',job:uuid,mime:'application/pdf',base64:'U29tZSBtYWxpY2lvdXMgZmlsZQ=='},{action:'schedule',revision:1,id:'T01',days:[{date:'2027-01-01',off:true}]}])assert.throws(()=>validate({...cmd,...c}))
 assert.throws(()=>project({kind:'OBSERVER',mime:'application/pdf',base64:'QQ=='},{...cmd,action:'download'}))
 const action=validate({...cmd,action:'import',text:'ЕСС 12 МИТ 5',id:'T01',date:'2026-12-20',revision:1})
 assert.ok(!('text' in action))
 assert.equal(action.values.ecc,12)
})
import {notify} from '../supabase/functions/sfp-test/notices.mjs'
test('optional relay is disabled by default and uses only explicitly queued recipients',async()=>{
 const bot='99999',secret='e'.repeat(40),req=new Request('https://example.org/notify',{method:'POST',headers:{'x-sfp-relay':secret}})
 const env=k=>({SFP_TEST_BOT_ID:bot,SFP_TEST_BOT_TOKEN:bot+':'+'w'.repeat(32),SFP_TEST_NOTIFICATIONS:'enabled',SFP_TEST_RELAY_SECRET:secret})[k]
 const calls=[],batch=[]
 const queue=async arg=>{calls.push(arg);return [{notice:123,recipient:'987',kind:'plan'}]}
 const send=async(url,init)=>{batch.push(JSON.parse(init.body));return Response.json({ok:true})}
 await assert.rejects(()=>notify(req,()=>undefined,queue,send),/AUTH/)
 assert.equal(calls.length,0)
 assert.equal((await notify(req,env,queue,send)).sent,1)
 assert.deepEqual(calls,[{bot},{bot,ack:123,delivered:true}])
 assert.equal(batch[0].chat_id,'987')
 assert.match(batch[0].text,/график/)
})

const assignment={action:'assign',month:'2026-12',date:'2026-12-16',due:'2026-12-17',rows:[{id:'T01'}],topic:'Practice',note:'Review'}
const samplePng={mime:'image/png',base64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='}
test('coaching accepts a single file for one employee and validates file type and size',()=>{
 const jpeg={mime:'image/jpeg',base64:Buffer.from('\xff\xd8\xff'+'X'.repeat(12),'latin1').toString('base64')}
 const pdf=n=>({mime:'application/pdf',base64:Buffer.from('%PDF-'+'X'.repeat(n-5)).toString('base64')})
 for(const file of [samplePng,jpeg,pdf(5242880)]){
  assert.equal(validate({...assignment,file}).file.mime,file.mime)
 }
 for(const file of [null,{},pdf(5242881),{...samplePng,mime:'image/jpeg'},{...samplePng,mime:'text/html'},{...samplePng,base64:'not valid'},{...samplePng,id:'T02'}]){
  assert.throws(()=>validate({...assignment,file}),/INVALID/)
 }
 assert.throws(()=>validate({...assignment,file:samplePng,rows:[{id:'T01'},{id:'T02'}]}),/INVALID/)
 assert.equal(validate(assignment).file,undefined)
})

test('a normal size PDF passes the file request limit but not the text request limit',async()=>{
 const file={mime:'application/pdf',base64:Buffer.from('%PDF-1.7\n'+'x'.repeat(120000)).toString('base64')}
 const send=body=>handle(new Request('https://example.org/',{method:'POST',headers:{'Content-Type':'application/json','X-Sfp-Lab':'a'.repeat(64)},body:JSON.stringify(body)}),
  ()=>undefined,async(_,c)=>{
   assert.equal(c.file.base64,file.base64)
   return {kind:'ADMIN',roster:[],now:'2026-12-16T10:00:00Z',today:'2026-12-16'}
  })
 assert.equal((await send({...assignment,file})).status,200)
 assert.equal((await send({...assignment,note:'x'.repeat(90000)})).status,400)
 assert.equal((await send({...assignment,file,rows:[{id:'T01'},{id:'T02'}]})).status,400)
})

test('coaching metadata is scoped to the current profile and never exposed to an observer',()=>{
 const jobs=[{id:'A',code:'T01'},{id:'B',code:'T02'}]
 const raw={kind:'HOSTESS',own:'T01',roster:[],jobs,files:['A','B'],now:'2026-12-16T10:00:00Z',today:'2026-12-16'}
 const own=project(raw,cmd)
 assert.deepEqual(own.files,['A'])
 assert.deepEqual(own.jobs,[jobs[0]])
 const viewer=project({...raw,kind:'OBSERVER'},cmd)
 assert.ok(!('jobs' in viewer)&&!('files' in viewer))
})
