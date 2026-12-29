import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {project,validate,risks,salary} from '../supabase/functions/sfp-test/engine.mjs'
import {handle} from '../supabase/functions/sfp-test/index.mjs'

const cmd={month:'2026-12',action:'dashboard'}
const sample=(ecc,day,source='daily')=>({ecc,h:4,meet:3,ea:1,date:'2026-12-'+day,source})
const rates={h:100,meet:100,ecc:100,ea:100,bonus:10,yapUnit:20,yapCoordinator:15}
const settings={ecc:100,h:80,meet:40,ea:10,gt:80,tg:30,calls:50,yap:2}
function profile(id){
 return {id,name:id,team:'IQOS',rates,settings,history:[],reports:[
   sample(50,12,'official'),sample(12,12),sample(11,14),sample(5,13,'official'),sample(40,31)]}
}
function dataset(kind='HOSTESS'){
 return {kind,roster:kind==='HOSTESS'?[profile('T01')]:[profile('T01'),profile('T02')],
  own:kind==='HOSTESS'?'T01':null,today:'2026-12-24',now:'2026-12-24T13:00:00Z',
  jobs:[{code:'T01'},{code:'T02'}],quizzes:[]}
}
test('employee isolation fails closed even for a mis-scoped server response',()=>{
 const raw=dataset()
 const r=project(raw,cmd)
 assert.deepEqual(r.jobs,[{code:'T01'}])
 assert.equal(r.list[0].rates,undefined)
 assert.equal(r.list[0].risk.coordinatorFine,undefined)
 assert.throws(()=>project({...raw,own:'T02'},cmd),/DENIED/)
 assert.throws(()=>project({...raw,roster:[...raw.roster,profile('T02')]},cmd),/DENIED/)
 assert.throws(()=>project({...raw,kind:'MANAGER'},cmd),/DENIED/)
 assert.throws(()=>project(raw,{...cmd,action:'annual'}),/DENIED/)
})
test('observer has no financials, history, raw reports or training',()=>{
 const r=project(dataset('OBSERVER'),cmd)
 assert.equal(r.list.length,2)
 for(const row of r.list){
   for(const k of ['rates','pay','reports','history'])assert.ok(!(k in row))
   for(const k of ['net','coordinatorFine','totalFine','yapFine'])assert.ok(!(k in row.risk))
 }
 for(const k of ['quizzes','jobs','revision'])assert.ok(!(k in r))
})
test('use latest official snapshot plus later days only, salary from snapshot only',()=>{
 const raw=dataset()
 const a=project(raw,cmd).list[0]
 assert.equal(a.official.ecc,5)
 assert.equal(a.current.ecc,16)
 assert.equal(a.group.ecc,23)
 assert.equal(a.delta.ecc,-7)
 raw.roster[0].reports.push(sample(70,18))
 const b=project(raw,cmd).list[0]
 assert.equal(b.current.ecc,86)
 assert.deepEqual(b.pay,a.pay)
 raw.roster[0].reports=[sample(20,12)]
 const x=project(raw,cmd).list[0]
 assert.equal(x.pay,undefined)
 assert.equal(x.risk.net,undefined)
})
test('grade bonus, EA cap and thresholds at equality',()=>{
 assert.deepEqual(salary(settings,settings,rates),{total:410,bonus:10,uncappedEa:true})
 assert.equal(salary({...settings,ea:40},settings,rates).total,710)
 assert.equal(salary({...settings,meet:39,ea:40},settings,rates).total,Math.round(100+100+97.5+150+rates.bonus))
 assert.equal(risks(settings,100,true,rates).totalFine,0)
 assert.equal(risks({...settings,gt:79,yap:3},100,true,rates).net,70)
})
test('one private attempt, no premature disclosure, no mark for absence',()=>{
 const raw=dataset()
 raw.quizzes=[{deadline:'2026-12-24T14:00:00Z',pass:80,
  questions:[{text:'Q',options:['A','B'],correct:0}],
  attempts:[{id:'T01',answers:{0:0},submitted:raw.now},{id:'T02',answers:{}}]}]
 const open=project(raw,cmd).quizzes[0]
 assert.equal(open.attempts.length,1)
 assert.equal(open.attempts[0].score,undefined)
 assert.equal(open.questions[0].correct,undefined)
 raw.quizzes[0].closed=raw.now
 const closed=project({...raw,kind:'ADMIN'},cmd).quizzes[0]
 assert.equal(closed.closedAt,raw.now)
 assert.equal(closed.attempts[0].score,100)
 assert.equal(closed.attempts[1].absent,true)
 assert.equal(closed.attempts[1].score,undefined)
 assert.equal(closed.questions[0].wrong,0)
})
test('strict command validation',()=>{
 for(const overrides of [{role:'ADMIN'},{empId:'T02'},{month:'2026-13'},{action:'__proto__'},
   {action:'reports',revision:1,source:'official',date:'2026-12-32',rows:[{id:'T01'}]}]){
    assert.throws(()=>validate({...cmd,...overrides}),/INVALID/)
 }
})
test('auth and method checks precede access to the database',async()=>{
 let reads=0
 const call=(headers,body=cmd)=>handle(new Request('https://example.org/',{
  method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)
 }),()=>undefined,async()=>{reads++;return dataset()})
 assert.equal((await call({})).status,401)
 assert.equal((await call({'X-Sfp-Init':'user=fake'})).status,401)
 const auth={'x-sfp-lab':'1'.repeat(64)}
 assert.equal((await call({...auth,origin:'https://example.org'})).status,403)
 assert.equal((await call(auth,{...cmd,role:'ADMIN'})).status,400)
 assert.equal(reads,0)
 assert.equal((await call(auth)).status,200)
 assert.equal(reads,1)
})
test('Telegram client does not default to lab mode',()=>{
 const html=readFileSync(new URL('../test.html',import.meta.url),'utf8')
 assert.match(html,/const lab=false/)
 assert.doesNotMatch(html,/script\.google\.com|LAB_ADMIN|x-sfp-lab/i)
 new Function(html.split('<script>').at(-1).split('</script>')[0])
})

test('daily reports cannot change the official net and the personal archive matches the card',()=>{
 const raw=dataset()
 const p=raw.roster[0]
 p.settings={...p.settings,gt:79,tg:29,yap:3}
 p.reports=[{...sample(52,12,'official'),h:19.5}]
 const a=project(raw,cmd).list[0]
 const cut={id:p.id,month:cmd.month,closed:false,settings:p.settings,rates:p.rates,cut:p.reports[0]}
 const personal=project({...raw,archiveRows:[cut]},{...cmd,action:'myYear'}).rows[11]
 assert.equal(a.pay.atCut.net,personal.net)
 assert.equal(a.pay.atCut.pct,20)
 assert.equal(a.pay.atCut.yapFine,20)
 assert.equal(a.pay.atCut.coordinatorFine,undefined)
 assert.notEqual(a.pay.atCut.net,a.risk.net)
 p.reports.push(sample(99,18))
 assert.deepEqual(project(raw,cmd).list[0].pay,a.pay)
 assert.equal(project({...raw,kind:'OBSERVER'},cmd).list[0].pay,undefined)
 assert.equal(project({...raw,kind:'ADMIN'},cmd).list[0].pay.atCut.coordinatorFine,15)
})
