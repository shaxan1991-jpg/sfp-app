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
const gross={cut:'2026-12-29',gross:500,deductions:50,net:450,incomplete:false}
const previousPay={...gross,cut:'2026-12-22',gross:333,net:283}
const two={...d,cards:[profile,{...profile,code:'D2',name:'Демо 2'}],extra:{
 D1:{...details.D1,pay:[previousPay,gross]},
 D2:{...details.D1,daily:[{day:'2026-12-30',...count}],pay:[{...gross,incomplete:true}]}
}}
const payHtml=render(two,'salary')
assert.match(payHtml,/По сотрудникам/)
assert.match(payHtml,/2 из 2/)
assert.match(payHtml,/>900</)
assert.match(payHtml,/Проверьте пороги/)
assert.doesNotMatch(payHtml,/283|1183|<x>|Выберите сотрудника/)
const mixed=render({...two,extra:{...two.extra,D2:{pay:[previousPay]}}},'salary')
assert.match(mixed,/1 из 2/)
assert.doesNotMatch(mixed,/283|733|900/)
const january={...two,month:'2027-01',today:'2027-01-15',manage:{team:[]},cards:two.cards.map(c=>({...c,plan:null,official:null}))}
const emptyPay=render(january,'salary')
assert.match(emptyPay,/Готовность данных/)
assert.match(emptyPay,/Открыть планы января/)
assert.match(emptyPay,/По правилам декабря 2026/)
assert.doesNotMatch(emptyPay,/После удержаний|>900<|>450<|правила расчёта пока не подтверждены/)
const ready={...january,cards:two.cards.map(c=>({...c,official:{...count,day:'2027-01-15'}})),extra:{}}
for(const c of ready.cards)ready.extra[c.code]={thresholds:{gt:90,tg:40,calls:50,yap:0},grade:'Демо',pay:[],forecast:{...gross,bonus:25,yapFine:10,cut:c.official.day,rules:'2026-12'}}
assert.match(render(ready,'salary'),/>900</)
assert.match(render(ready,'salary',0),/>450</)
assert.doesNotMatch(render(ready,'salary',0),/Расчёта за этот месяц пока нет/)
assert.doesNotMatch(render({...ready,role:'OBSERVER'},'salary'),/Готовность данных|>900</)
assert.doesNotMatch(render({...ready,role:'HOSTESS'},'salary'),/По правилам декабря 2026|>450</)
const partial=structuredClone(ready)
partial.extra.D1.thresholds.gt=null
assert.match(render(partial,'salary'),/Частичный прогноз/)
assert.match(render(partial,'salary',0),/Нужны данные · пороги и YAP/)
assert.doesNotMatch(render(partial,'salary'),/>900</)
const mixedDays=structuredClone(ready)
mixedDays.cards[0].official.day=mixedDays.extra.D1.forecast.cut='2027-01-12'
assert.match(render(mixedDays,'salary'),/Другой срез · 12.01/)
assert.doesNotMatch(render(mixedDays,'salary'),/>900</)
const finished=structuredClone(ready)
finished.today='2027-01-31'
for(const c of finished.cards)c.official.day=finished.extra[c.code].forecast.cut=finished.today
assert.match(render(finished,'salary'),/Оценка за январь/)
assert.doesNotMatch(render(finished,'salary'),/при том же темпе/)
console.log('OK · January forecast, eligibility, coverage, mixed cuts, final day and roles')
const daysHtml=render(two,'history')
assert.match(daysHtml,/29\.12 · Учтено 2 из 2/)
assert.match(daysHtml,/30\.12 · Учтено 1 из 2/)
assert.match(daysHtml,/Часы<\/small>13</)
assert.match(daysHtml,/Часы<\/small>6,5</)
assert.doesNotMatch(daysHtml,/Выберите сотрудника|<x>|NaN/)
for(const role of ['OBSERVER','HOSTESS']){
 for(const t of ['history','salary'])assert.doesNotMatch(render({...two,role},t),/По сотрудникам|Учтено|Проверьте пороги|>900</)
}
const coverage=render({...two,line:{...line,summary:{total:8,recorded:1,opened:0,late:0,finished:0},staff:[{recorded:false,name:'Нет отметки'},{recorded:true,name:'С отметкой',videoStart:'10:30'}]}},'line')
assert.match(coverage,/Неполные данные<\/span><span>1</)
assert.match(coverage,/Нет записи<\/span><span>7</)
assert.match(coverage,/Есть видео, нет геолокации/)
assert.ok(coverage.indexOf('С отметкой')<coverage.indexOf('Нет отметки'))
console.log('OK · team history, same-date salary, partial coverage and private views')
for(const tab of ['kpi','salary','line','history'])assert.doesNotMatch(render({...d,role:'OBSERVER'},tab,0),/Зарплата|После удержаний|Неполные отчёты|Дневные отчёты|Пороги и YAP/)
assert.match(render({...d,month:'2027-01',cards:[{...profile,plan:null,current:null,official:null}]}),/Декабрь 2026/)
assert.doesNotMatch(render({...d,role:'HOSTESS',cards:[{...profile,plan:null,current:null,official:null}]}),/Итого по полным|NaN/)
const demo={...two,month:'2027-01',cards:[{...profile,official:null},{...profile,code:'D2',name:'Демо 2',current:{...count,ecc:4,meet:1},official:null}]}
const teamPage=render(demo)
assert.match(teamPage,/Рейтинг по ECC/)
assert.match(teamPage,/LE 46,5/)
assert.ok(teamPage.indexOf('Демо 2')<teamPage.indexOf('Пример &lt;'))
const meetHtml=render(demo,'kpi',-1,'meet')
assert.ok(meetHtml.indexOf('Пример &lt;')<meetHtml.indexOf('Демо 2'))
assert.match(render({...demo,cards:[demo.cards[0],{...demo.cards[1],current:null}]}),/Без плана или факта · 1/)
assert.equal((render(two).match(/class="rank">1</g)||[]).length,2)
assert.doesNotMatch(render(two),/LE по темпу/)
assert.match(render(demo,'kpi',0),/LE по темпу/)
const money={...gross,bonus:25,yapFine:10,rules:'2026-12'}
const withLe={...two,extra:{D1:{...two.extra.D1,forecast:money},D2:{...two.extra.D2,forecast:{...money,cut:'2026-12-28'}}}}
assert.match(render(withLe,'salary'),/Частичный прогноз · 1 из 2/)
assert.match(render(withLe,'salary',0),/Как получился прогноз/)
for(const role of ['HOSTESS','OBSERVER']){
 assert.doesNotMatch(render({...withLe,role},'salary'),/Как получился прогноз|Рейтинг по|Данные за месяц/)
 assert.doesNotMatch(render({...demo,role}),/data-rank|LE по темпу|data-current/)
}
console.log('OK · KPI ranking, ties, no plan, monthly pace, separate payroll forecast')
const monthDays=(month,n)=>Array.from({length:n},(_,i)=>({date:month+'-'+String(i+1).padStart(2,'0'),total:4,recorded:0,opened:0,finished:0,late:0,noFinish:0,shortVideo:0,staticGeo:0}))
const december=monthDays('2026-12',31)
Object.assign(december[26],{recorded:4,opened:3,late:1,finished:3,noFinish:1,shortVideo:1,staticGeo:2})
const calendarUI=render({...d,calendar:december},'line')
assert.equal((calendarUI.match(/data-date=/g)||[]).length,31)
assert.match(calendarUI,/Финиш без полного открытия<\/span><span>1</)
assert.match(calendarUI,/Неполное открытие<\/span><span>1</)
assert.match(calendarUI,/data-date="2026-12-27"[^>]*class="review"/)
assert.match(calendarUI,/data-date="2026-12-30"[^>]*aria-pressed="true"/)
assert.match(calendarUI,/Всего записей<\/span><span>4</)
assert.match(calendarUI,/Статичная геолокация<\/span><span>2</)
const unclosed={...d,calendar:december,line:{...line,staff:[{recorded:true,opened:true,finished:false}]}}
assert.match(render(unclosed,'line'),/Нет отметки финиша/)
assert.doesNotMatch(render({...unclosed,today:line.date},'line'),/Нет отметки финиша/)
assert.match(render({...d,calendar:december.map((s,i)=>i===26?{...s,finished:4}:s)},'line'),/Не удалось сверить календарь/)
const januaryUI=render({...january,today:'2027-01-02',line:{...line,date:'2027-01-02'},calendar:monthDays('2027-01',2)},'line')
assert.equal((januaryUI.match(/data-date=/g)||[]).length,2)
assert.equal((januaryUI.match(/class="future"/g)||[]).length,29)
assert.match(januaryUI,/пока нет записей о сменах/)
assert.doesNotMatch(januaryUI,/data-date="2027-01-03"/)
assert.match(render({...d,calendar:december.slice(1)},'line'),/Не удалось сверить календарь/)
for(const role of ['OBSERVER','HOSTESS'])assert.doesNotMatch(render({...d,calendar:december,role},'line'),/data-date=|Смены за месяц/)
assert.equal((render({...d,month:'2028-02',today:'2028-03-15',line:{...line,date:'2028-02-29'},calendar:monthDays('2028-02',29)},'line').match(/data-date=/g)||[]).length,29)
console.log('OK · monthly shifts, partial openings, finish counts, dates, leap year and roles')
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
 const scrolled=[],main={querySelector:id=>({scrollIntoView(){scrolled.push(id)}})},refresh={},seen=[]
 globalThis.window={Telegram:{WebApp:{initData:'example',ready(){},expand(){}}},scrollTo(){},addEventListener(name,fn){this[name]=fn}}
 globalThis.document={querySelector:s=>s==='main'?main:refresh}
 globalThis.fetch=async(url,opts)=>{
  const req=JSON.parse(opts.body)
  seen.push(req)
  assert.equal(opts.headers['x-sfp-init'],'example')
  const jan=req.month==='2027-01'
  const card=jan?{...profile,plan:null,official:null,group:null,current:null}:profile
  return Response.json({...d,ok:true,month:req.month,cards:[card],role,calendar:jan?monthDays('2027-01',2):december,line:{...line,role,date:req.date||(jan?'2027-01-02':'2026-12-31')}})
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
 if(role==='ADMIN'){
  await click({rank:'hours'})
  assert.match(main.innerHTML,/Рейтинг по часам/)
  await click({current:'1'})
  assert.match(main.innerHTML,/Январь 2027 · Данные/)
  assert.deepEqual(seen.pop(),{month:'2027-01'})
  await click({step:'-1'})
  seen.pop()
 }
 if(role!=='HOSTESS')await click({person:'0'})
 assert.match(main.innerHTML,/Срез по 29.12.2026/)
 if(role==='OBSERVER')assert.doesNotMatch(main.innerHTML,/Зарплата/)
 else {
  await click({tab:'salary'})
  assert.match(main.innerHTML,/После удержаний/)
  await click({tab:'history'})
  assert.match(main.innerHTML,/Дневные отчёты/)
  if(role==='ADMIN'){
   main.onchange({target:{id:'person',value:'-1'}})
   assert.match(main.innerHTML,/Учтено 1 из 1/)
   await click({person:'0'})
   assert.match(main.innerHTML,/Дневные отчёты/)
   await click({tab:'salary'})
   await click({person:'-1'})
   assert.match(main.innerHTML,/По сотрудникам/)
   await click({person:'0'})
   assert.match(main.innerHTML,/Пороги и YAP/)
  }
 }
 await click({tab:'line'})
 if(role==='ADMIN'){
  await click({day:'1'})
  assert.equal(seen.length,2)
  await click({day:'-1'})
  assert.deepEqual(seen.pop(),{month:'2026-12',date:'2026-12-30'})
  assert.match(main.innerHTML,/value="2026-12-30"/)
  await click({date:'2027-01-01'})
  assert.equal(seen.length,2)
  await click({date:'2026-12-27'})
  assert.deepEqual(seen.pop(),{month:'2026-12',date:'2026-12-27'})
  assert.match(main.innerHTML,/value="2026-12-27"/)
  assert.equal(scrolled.at(-1),'#shift-day')
  await click({calendar:'1'})
  assert.equal(scrolled.at(-1),'#calendar')
 }
 main.onchange({target:{id:'line',validity:{valid:true},value:'2026-12-25'}})
 await tick()
 assert.match(main.innerHTML,/value="2026-12-25"/)
 await click({step:'1'})
 assert.deepEqual(seen,[{month:'2027-01'},{month:'2026-12'},{month:'2026-12',date:'2026-12-25'},{month:'2027-01'}])
 window.pagehide()
 console.log('OK · navigation',role)
}

const {pasteRows,parseCells}=await import('./dashboard.mjs')
const testTeam=[{name:'Пример Один',code:'E1'},{name:'Пример Два',code:'E2'}]
const upload=pasteRows('E1\t301\t60\t11\t120,5\nПример Два 200 80 10 115',testTeam,'plans','2027-01-31')
assert.equal(upload.size,2)
assert.equal(upload.get('E1')[3],120.5)
assert.throws(()=>pasteRows('E1 300 60 10 120\nE1 310 60 10 120',testTeam,'plans','2027-01-31'))
assert.throws(()=>pasteRows('E4 300 60 10 120',testTeam,'plans','2027-01-31'))
assert.throws(()=>parseCells([110,0,1,0],'thresholds','2026-12-31'))
assert.throws(()=>parseCells([10,2,1,25],'official','2027-01-01'))
assert.throws(()=>parseCells([10,2,1,''],'official','2027-01-01'))
assert.throws(()=>parseCells([0,2,1,5],'plans','2027-01-01'))
assert.deepEqual(parseCells([0,0,0,0],'thresholds','2027-01-01'),[0,0,0,0])
assert.equal((await handle(req({...query,kind:'plans',rev:1,rows:[]}),db)).status,401)
assert.equal((await handle(req({...query,kind:'delete',rev:1}),db)).status,400)
assert.equal((await handle(req({...query,kind:'add',rev:1,role:'ADMIN'}),db)).status,400)
assert.equal((await handle(req({...query,kind:'archive',rev:1,code:'E1'},''),db)).status,401)
console.log('OK · bulk paste, dates, roles, validation and signed write boundary')

// Exercise the same entry points as the phone with a synthetic server.
const fields=Array.from({length:4},()=>({raw:'',defaultValue:'',get value(){return this.raw},set value(v){this.raw=String(v)}}))
const fieldSet={dataset:{i:'0'},querySelectorAll:()=>fields}
const nodes=new Map()
function byId(k){if(!nodes.has(k))nodes.set(k,{value:'',innerHTML:'',textContent:''});return nodes.get(k)}
const view={querySelector:byId,querySelectorAll:()=>[fieldSet]}
const staff={code:'E1',name:'Демо',team:'IQOS',grade:'Мастер',prior:[300,60,10,125]}
const writeCalls=[]
globalThis.window={Telegram:{WebApp:{initData:'sample',ready(){},expand(){}}},location:{search:'?month=2026-12'},scrollTo(){},addEventListener(n,f){this[n]=f}}
globalThis.document={querySelector:s=>s==='main'?view:byId(s)}
globalThis.fetch=async(url,opts)=>{
 const req=JSON.parse(opts.body)
 if(req.kind){writeCalls.push(req);return Response.json({ok:true,rev:2})}
 return Response.json({ok:true,month:req.month,today:'2027-01-02',role:'ADMIN',cards:[{...staff,plan:null}],extra:{E1:{cuts:[],daily:[],pay:[],thresholds:null}},line:{role:'ADMIN',date:'2027-01-02',staff:[]},manage:{rev:1,team:[staff]}})
}
const tick=()=>new Promise(r=>setImmediate(r))
const click=async(dataset={},attr='')=>{view.onclick({target:{closest:()=>({dataset,hasAttribute:x=>x===attr})}});await tick()}
const Real=Date
globalThis.Date=class extends Real{constructor(...args){super(...(args.length?args:['2027-01-02T06:55:00Z']))}}
await import('./dashboard.mjs?case=management')
await tick()
globalThis.Date=Real
assert.match(view.innerHTML,/Управление/)
await click({mode:'menu'})
assert.match(view.innerHTML,/Планы · Январь 2027/)
await click({},'data-now')
assert.match(view.innerHTML,/из прошлого месяца/)
await click({},'data-copy')
assert.deepEqual(fields.map(x=>Number(x.value)),staff.prior)
await click({},'data-preview')
assert.match(byId('#confirm').innerHTML,/Подтвердить/)
await click({},'data-cancel')
assert.equal(writeCalls.length,0)
await click({},'data-preview')
await click({},'data-apply')
assert.deepEqual(writeCalls,[{month:'2027-01',kind:'plans',rev:1,rows:[{code:'E1',values:staff.prior}]}])
assert.match(view.innerHTML,/Сохранено/)
await click({mode:'menu'})
await click({mode:'roster'})
assert.match(view.innerHTML,/Добавить сотрудника/)
await click({state:'E1'})
assert.match(byId('#confirm').innerHTML,/В архив/)
await click({},'data-cancel')
await click({mode:'add'})
byId('#nm').value='Новый пример'
byId('#team').value='IQOS'
byId('#grade').value='Базовый'
await click({},'data-preview')
assert.match(byId('#confirm').innerHTML,/Новый пример/)
await click({},'data-cancel')
await click({mode:'official'})
byId('#bulk').value='E1 11 2 1 6,5'
await click({},'data-fill')
await click({},'data-preview')
assert.match(byId('#confirm').innerHTML,/02.01.2027/)
assert.equal(writeCalls.length,1)
window.pagehide()
console.log('OK · employee management, copy month, paste, cancel, preview and save')
