import assert from 'node:assert/strict'
import {handle,telegram} from '../supabase/functions/sfp-mobile/core.mjs'
import {render,shiftMonth} from './dashboard.mjs'

const count={ecc:3,meet:2,ea:1,hours:6.5}
const profile={code:'D1',name:'Пример <x>',team:'Демо',plan:{ecc:4,meet:2,ea:1,hours:7},current:count,official:{...count,day:'2026-12-29'},group:null,dailyCount:0,draftDays:['2026-12-30'],missingDays:[]}
const details={D1:{grade:'Демо',daily:[{day:'2026-12-30',...count,hours:null}],cuts:[profile.official],pay:[{cut:'2026-12-29',net:1234,incomplete:true}]}}
const line={date:'2026-12-30',summary:{total:1,opened:0},staff:[{name:profile.name,recorded:true,shortVideo:true}]}
const d={role:'ADMIN',line,month:'2026-12',today:'2027-01-02',cards:[profile],extra:details}
assert.equal(shiftMonth('2027-01',-1),'2026-12')
assert.equal(shiftMonth('2026-12',1),'2027-01')
assert.equal(shiftMonth('2024-03',-1),'2024-02')
assert.match(render(d),/75%/)
assert.doesNotMatch(render(d),/<x>/)
assert.match(render(d,'kpi',0),/Неполные отчёты/)
assert.match(render(d,'line'),/короче 4/)
assert.match(render(d,'history',0),/30.12/)
assert.match(render(d,'salary',0),/Не все пороги/)
assert.match(render({...d,role:'HOSTESS'},'salary'),/После удержаний/)
for(const tab of ['kpi','salary','line','history'])assert.doesNotMatch(render({...d,role:'OBSERVER'},tab,0),/Зарплата|После удержаний|Неполные отчёты|Дневные отчёты|Пороги и YAP/)
assert.match(render({...d,month:'2027-01',cards:[{...profile,plan:null,current:null,official:null}]}),/Декабрь 2026/)
assert.doesNotMatch(render({...d,role:'HOSTESS',cards:[{...profile,plan:null,current:null,official:null}]}),/Итого по полным|NaN/)
const url='https://example.invalid',origin='https://sfp-samarkand-telegram-test.shaxan-1312.chatgpt.site'
const req=(body,init='bad',from=origin)=>new Request(url,{method:'POST',headers:{origin:from,'x-sfp-init':init,'content-type':'application/json'},body:JSON.stringify(body)})
const db={bot:()=>1234567,read:()=>{throw Error('unexpected read')}}
const query={month:d.month}
assert.equal((await handle(req(query,'bad','https://example.invalid'),db)).status,403)
assert.equal((await handle(req(query,''),db)).status,401)
assert.equal((await handle(req({...query,role:'ADMIN'}),db)).status,400)
assert.equal((await handle(req({...query,date:'2026-12-32'}),db)).status,400)
assert.equal((await handle(req({...query,date:'2027-01-01'}),db)).status,400)
assert.equal((await handle(req(query),db)).status,401)
assert.equal((await handle(req(query),{bot:()=>null})).status,503)
const opts=await handle(new Request(url,{method:'OPTIONS',headers:{origin}}),db)
assert.equal(opts.headers.get('Access-Control-Allow-Origin'),origin)
assert.equal(opts.status,204)
// Ephemeral key for offline verification of the signed-data format.
const pair=await crypto.subtle.generateKey('Ed25519',true,['sign','verify'])
const key=Buffer.from(await crypto.subtle.exportKey('raw',pair.publicKey)).toString('hex')
const now=Date.now(),stamp=Math.floor(now/1000),user=JSON.stringify({id:81234})
const bytes=new TextEncoder().encode('1234567:WebAppData\nauth_date='+stamp+'\nuser='+user)
const signature=Buffer.from(await crypto.subtle.sign('Ed25519',pair.privateKey,bytes)).toString('base64url')
const raw=String(new URLSearchParams({user,signature,auth_date:stamp}))
assert.equal(await telegram(raw,'1234567',now,key),'tg:1234567:81234')
await assert.rejects(telegram(raw,'1234567',now+601000,key))
await assert.rejects(telegram(raw,'1234567',now))
console.log('OK · mobile dashboard, roles, dates and request validation')

// Run the actual navigation handlers against synthetic Telegram and API responses.
for(const role of ['ADMIN','HOSTESS','OBSERVER']){
 const main={},refresh={},seen=[]
 globalThis.window={Telegram:{WebApp:{initData:'example',ready(){},expand(){}}},scrollTo(){},addEventListener(name,fn){this[name]=fn}}
 globalThis.document={querySelector:s=>s==='main'?main:refresh}
 globalThis.fetch=async(url,opts)=>{
  const req=JSON.parse(opts.body)
  seen.push(req)
  assert.equal(opts.headers['x-sfp-init'],'example')
  const jan=req.month==='2027-01'
  const card=jan?{...profile,plan:null,official:null,group:null,current:null}:profile
  return Response.json({...d,ok:true,month:req.month,cards:[card],role,line:{...line,role,date:req.date||(jan?'2027-01-02':'2026-12-31')}})
 }
 const tick=()=>new Promise(r=>setImmediate(r))
 const click=async dataset=>{main.onclick({target:{closest:()=>({dataset})}});await tick()}
 const RealDate=Date
 globalThis.Date=class extends RealDate{constructor(...args){super(...(args.length?args:['2026-12-31T20:30:00Z']))}}
 await import('./dashboard.mjs?case='+role)
 await tick()
 globalThis.Date=RealDate
 assert.match(main.innerHTML,/Январь 2027/)
 await click({step:'-1'})
 if(role!=='HOSTESS')await click({person:'0'})
 assert.match(main.innerHTML,/Срез по 29.12.2026/)
 if(role==='OBSERVER')assert.doesNotMatch(main.innerHTML,/Зарплата/)
 else {
  await click({tab:'salary'})
  assert.match(main.innerHTML,/После удержаний/)
  await click({tab:'history'})
  assert.match(main.innerHTML,/Дневные отчёты/)
 }
 await click({tab:'line'})
 main.onchange({target:{id:'line',validity:{valid:true},value:'2026-12-25'}})
 await tick()
 assert.match(main.innerHTML,/value="2026-12-25"/)
 await click({step:'1'})
 assert.deepEqual(seen,[{month:'2027-01'},{month:'2026-12'},{month:'2026-12',date:'2026-12-25'},{month:'2027-01'}])
 window.pagehide()
 console.log('OK · navigation',role)
}
