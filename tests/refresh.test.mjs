import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createContext,runInContext} from 'node:vm'
import {project} from '../supabase/functions/sfp-test/engine.mjs'

const html=readFileSync(new URL('../test.html',import.meta.url),'utf8')
const script=html.split('<script>').at(-1).split('</script>')[0]
const month='2026-04'
const cmd={action:'dashboard',month}
const row=(day,ecc,source='daily')=>({date:month+'-'+day,source,ecc,meet:2,ea:1,h:4})
const profile=(id,n)=>({
 id,name:id,team:'IQOS',history:[],reports:[row(10,n,'official')],
 settings:{ecc:100,meet:10,ea:5,h:40,grade:'A',gt:100,tg:100,calls:100,yap:0},
 rates:{ecc:100,meet:100,ea:100,h:100,bonus:10,yapUnit:1,yapCoordinator:1}
})
function snapshot(kind='HOSTESS'){
 return {kind,own:kind==='HOSTESS'?'T01':null,today:month+'-15',now:month+'-15T07:30:00Z',
  roster:kind==='HOSTESS'?[profile('T01',40)]:[profile('T01',40),profile('T02',30)]}
}

test('same-day reports stay separate and replacing daily totals with an official cut updates pay once',()=>{
 const raw=snapshot('ADMIN')
 const prev=project(raw,cmd).list
 raw.roster[0].reports.push(row(15,5))
 raw.roster[1].reports.push(row(15,8))
 const daily=project(raw,cmd).list
 assert.deepEqual(daily.map(x=>[x.current.ecc,x.le.ecc]),[[45,90],[38,76]])
 assert.deepEqual(daily.map(x=>x.pay),prev.map(x=>x.pay))
 for(const [i,x] of daily.entries())raw.roster[i].reports.push({...row(15,0,'official'),...x.current})
 const updated=project(raw,cmd).list
 for(const [i,x] of updated.entries()){
  assert.deepEqual(x.current,daily[i].current)
  assert.deepEqual(x.le,daily[i].le)
  assert.equal(x.pay.now.total,[145,138][i])
  assert.equal(x.reportCount,1)
 }
})

// Run the actual client and its click and visibility handlers with a simulated clock.
async function client(role='HOSTESS'){
 const raw=snapshot(role),timers=new Map(),listeners={},calls=[]
 const app={setAttribute(){},removeAttribute(){},classList:{add(){},remove(){}}}
 const modal={close(){this.open=false},replaceChildren(){}}
 const document={hidden:false,querySelector:s=>({'#app':app,'#modal':modal,'#toast':{}}[s]),
  addEventListener:(name,fn)=>{listeners[name]=fn}}
 const context=createContext({
  document,AbortSignal,scrollY:17,window:{Telegram:{WebApp:{ready(){},expand(){},initData:'fixture'}},scrollTo(){}},
  setInterval(){},setTimeout(fn,ms){timers.set(fn,ms);return fn},clearTimeout(fn){timers.delete(fn)},
  async fetch(url,req){
   const body=JSON.parse(req.body)
   calls.push(body)
   if(context.offline)throw Error('UNAVAILABLE')
   return {ok:true,json:async()=>project(raw,body)}
  }
 })
 const run=code=>runInContext(code,context)
 await run(script.replace('clearState();load()', "clearState();month='2026-04';load()"))
 assert.ok(app.innerHTML.includes('Выполнение плана ECC'))
 function tick(ms){
  const timersDue=[...timers].filter(([,time])=>time===ms)
  assert.equal(timersDue.length,1)
  const [[fn]]=timersDue
  timers.delete(fn)
  return fn()
 }
 const click=a=>listeners.click({target:{closest:()=>({dataset:{a}})}})
 const hide=value=>{document.hidden=value;listeners.visibilitychange()}
 return {raw,app,modal,context,calls,run,tick,click,hide,timers}
}

test('KPI and pay tabs refresh in place and use only the active month',async()=>{
 const {app,raw,calls,click,tick,run}=await client()
 click('card:kpi')
 raw.roster[0].reports.push(row(15,5))
 await tick(30000)
 assert.match(app.innerHTML,/Итого \(\+5\)/)
 assert.match(app.innerHTML,/45 · 45%/)
 click('card:pay')
 assert.match(app.innerHTML,/90 сум/)
 raw.roster[0].reports.push({...row(15,45,'official'),meet:4,ea:2,h:8})
 await tick(30000)
 assert.match(app.innerHTML,/145 сум/)
 assert.equal(run('detail'),'pay')
 assert.deepEqual(calls,[cmd,cmd,cmd])
})

test('refresh pauses in the background, respects dialogs and resumes after network errors',async()=>{
 const {modal,context,calls,hide,timers,tick,run}=await client()
 hide(true)
 assert.equal(timers.size,0)
 hide(false)
 await tick(0)
 modal.open=true
 await tick(30000)
 modal.open=false
 run('busy=true')
 await tick(30000)
 run('busy=false')
 assert.equal(calls.length,2)
 context.offline=true
 await tick(30000)
 context.offline=false
 await tick(30000)
 assert.equal(calls.length,4)
 assert.equal([...timers.values()].filter(v=>v===30000).length,1)
 run("page='quiz';d.quizzes=[{closed:false}];scheduleRefresh()")
 assert.ok([...timers.values()].includes(7000))
})

test('coordinator and observer dashboards refresh without polling during data entry',async()=>{
 for(const role of ['ADMIN','OBSERVER']){
  const {click,hide,run,app,tick,timers}=await client(role)
  await tick(30000)
  click('team')
  await tick(30000)
  click('person:T02')
  await tick(30000)
  assert.equal(run('id'),'T02')
  if(role==='OBSERVER')assert.doesNotMatch(app.innerHTML,/Зарплата|сум</)
  if(role==='ADMIN'){
   click('reports')
   hide(true)
   hide(false)
   assert.equal(timers.size,0)
   for(const page of ['assign','create','paste','manager','compose','schedule','annual']){
    assert.equal(run("page='"+page+"';refreshDelay(true)"),0)
   }
  }
 }
})

test('attendance filters exclude days off and future starts, show incomplete reports and accept zero totals',async()=>{
 const {raw,app,click,tick,run}=await client('ADMIN')
 const date=raw.today
 raw.roster.push(profile('T03',10),profile('T04',8))
 raw.ops=[
  {id:'T01',schedule:[{date,start:'12:00',h:6}],pending:[{date,values:{ecc:0,h:3}},{date:'2026-04-11',values:{h:4}}]},
  {id:'T02',schedule:[{date,start:'22:00',h:2}]},
  {id:'T03',visits:[{date,start:'2026-04-15T06:15:00Z',end:'2026-04-15T06:45:00Z'}]}
 ]
 raw.roster[2].team='B&B'
 await tick(30000)
 click('team')
 click('attendance')
 assert.match(app.innerHTML,/Без отчёта · 2/)
 assert.match(app.innerHTML,/Смена впереди/)
 assert.match(app.innerHTML,/Нет смены/)
 click('reportFilter:waiting')
 assert.match(app.innerHTML,/Неполный отчёт/)
 assert.match(app.innerHTML,/Meet, EA/)
 assert.doesNotMatch(app.innerHTML,/T02|T04|11\.04\.2026/)
 assert.match(app.innerHTML,/T03/)
 click('team:IQOS')
 assert.doesNotMatch(app.innerHTML,/T03/)
 raw.roster[0].reports.push({...row(15,0),meet:0,ea:0,h:0})
 raw.ops[0].pending=[]
 await tick(30000)
 assert.equal(run('reportFilter'),'waiting')
 assert.match(app.innerHTML,/Без отчёта · 0/)
 click('reportFilter:done')
 assert.match(app.innerHTML,/T01 · .*Отчёт принят/)
 click('calendar:T01')
 assert.match(app.innerHTML,/В дневном отчёте<\/span><b>0 ч/)
 click('back')
 assert.equal(run('reportFilter'),'done')
})

test('late reports and visit days have separate boundaries in Samarkand',async()=>{
 const {raw,app,click,run,tick}=await client('ADMIN')
 const date=raw.today
 raw.ops=[{id:'T01',schedule:[{date,start:'12:00',h:6}]}]
 raw.workday=date
 raw.today='2026-04-16'
 raw.now='2026-04-16T00:59:30+05:00'
 await tick(30000)
 click('team')
 click('attendance')
 assert.equal(run('chosenDay'),date)
 assert.match(app.innerHTML,/Ждём отчёт до 01:00/)
 raw.now='2026-04-16T01:00:00+05:00'
 await tick(30000)
 assert.match(app.innerHTML,/Нет отчёта/)
 click('back')
 click('attendance')
 assert.equal(run('chosenDay'),raw.today)
 assert.equal(run('workingDay()'),date)
 assert.match(app.innerHTML,/Без отчёта · 0/)
})

test('shift reminder opens its own date and the attendance screen remains private',async()=>{
 const {click,run,raw,tick,app}=await client()
 raw.messages=[{id:1,day:'2026-04-13',destination:'calendar',created:raw.now,message:'Смена'}]
 await tick(30000)
 click('attendance')
 assert.equal(run('page'),'home')
 click('tasks')
 click('notice:1')
 assert.equal(run('chosenDay'),'2026-04-13')
 assert.match(app.innerHTML,/13\.04\.2026/)
 assert.doesNotMatch(app.innerHTML,/Без отчёта ·/)
 const observer=await client('OBSERVER')
 observer.click('attendance')
 assert.equal(observer.run('page'),'home')
})
