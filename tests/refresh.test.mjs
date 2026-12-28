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
