import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createContext,runInContext} from 'node:vm'
import {project,validate} from '../supabase/functions/sfp-test/engine.mjs'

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
 const modal={showModal(){this.open=true},close(){this.open=false},replaceChildren(){}}
 const document={hidden:false,querySelectorAll:()=>[],querySelector:s=>({'#app':app,'#modal':modal,'#toast':{}}[s]),
  addEventListener:(name,fn)=>{listeners[name]=fn}}
 const context=createContext({
  document,AbortSignal,scrollY:17,window:{Telegram:{WebApp:{ready(){},expand(){},initData:'fixture'}},scrollTo(){}},
  setInterval(){},setTimeout(fn,ms){timers.set(fn,ms);return fn},clearTimeout(fn){timers.delete(fn)},
  async fetch(url,req){
   const body=JSON.parse(req.body)
   calls.push(body)
   if(context.offline)throw Error('UNAVAILABLE')
   return {ok:true,json:async()=>structuredClone(project(raw,body))}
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
 return {raw,app,modal,context,calls,run,tick,click,hide,timers,listeners}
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

const readyBlock='Когда начинается отчётный день?\r\n− В полночь\r\n+ В 01:00\r\n— В 02:00\r\n\r\nГде посмотреть план?\n+ В кабинете\n- В чате'
const trial=()=>({
 id:'00000000-0000-4000-8000-000000000001',title:'Бриф',opened:month+'-15T07:20:00Z',deadline:month+'-15T07:45:00Z',
 pass:80,questions:[{text:'Простой',options:['A','B'],correct:0},{text:'Сложный',options:['C','D'],correct:1},{text:'Третий',options:['E','F'],correct:0}],
 attempts:[{id:'T01',answers:{0:0,1:1,2:0},submitted:month+'-15T07:26:00Z'},{id:'T02',answers:{0:0,1:0}},{id:'T03',answers:{}},{id:'T04',answers:{}}]
})
const brief=()=>({id:'00000000-0000-4000-8000-000000000002',title:'Бриф',body:'Текст',category:'brief',audience:'IQOS',posted:month+'-15T07:10:00Z',read:[]})

test('training import checks each question, supports iPhone punctuation and escapes pasted text',async()=>{
 const {run,context}=await client('ADMIN')
 const parse=value=>{context.value=value;return run('parseQuestions(value)')}
 const items=parse(readyBlock)
 assert.equal(items.length,2)
 assert.equal(items[0].correct,1)
 assert.equal(items[1].correct,0)
 assert.equal(items[0].options[1],'В 01:00')
 for(const input of ['','Q\n+ A','Q\n+ A\n+ B','Q\n- A\n- B','Q\n+ A\n- a','Q\n+ A\nB','Q\n+\n- B','Q\n+ A\n- B\n- C\n- D\n- E\n- F\n- G',Array(41).fill('Q\n+ A\n- B').join('\n\n')]){
  assert.throws(()=>parse(input))
 }
 assert.equal(parse(Array(40).fill('Q\n+ A\n- B').join('\n\n')).length,40)
 parse('<img>\n+ <b>\n- B')
 const editor=run('editor(parseQuestions(value)[0])')
 assert.match(editor,/&lt;img&gt;/)
 assert.doesNotMatch(editor,/<img>|<b>/)
})

test('brief audience is preselected, import is editable and only the final submit launches a test',async()=>{
 const {raw,app,context,click,calls,tick,listeners}=await client('ADMIN')
 raw.roster[1].team='B&B'
 raw.materials=[brief()]
 await tick(30000)
 const elements={'#exam .submit':{},'#bulkPanel':{open:true},'#bulkQuestions':{value:readyBlock},'#bulkStatus':{},'#questions':{}}
 const section=q=>({
  querySelector:key=>key==='textarea'?{value:q.text}:q.correct>=0?{value:q.correct}:null,
  querySelectorAll:()=>q.options.map(value=>({value}))
 })
 const form=elements['#exam']={id:'exam',querySelectorAll:()=>[section({text:'',options:['','',''],correct:-1})]}
 const query=context.document.querySelector
 context.document.querySelector=k=>elements[k]||query(k)
 context.document.querySelectorAll=()=>[{}]
 click('learn')
 click('library')
 click('openMaterial:'+raw.materials[0].id)
 click('fromBrief')
 assert.match(app.innerHTML,/Вставить готовые вопросы/)
 assert.match(app.innerHTML,/value="T01" checked/)
 assert.doesNotMatch(app.innerHTML,/value="T02"/)
 assert.match(elements['#exam .submit'].textContent,/1 чел/)
 click('fillQuestions')
 assert.equal(elements['#bulkQuestions'].value,'')
 assert.equal((elements['#questions'].innerHTML.match(/card question/g)||[]).length,2)
 assert.equal(calls.length,2)
 form.querySelectorAll=()=>[section({text:'Изменено',options:['A','B'],correct:1})]
 context.FormData=class {
  getAll(){return ['T01']}
  get(k){return {title:'Бриф',minutes:'10',pass:'80'}[k]}
 }
 const submit=()=>listeners.submit({preventDefault(){},target:form})
 elements['#bulkQuestions'].value='Неприменённые вопросы'
 await submit()
 assert.equal(calls.length,2)
 elements['#bulkQuestions'].value=''
 await submit()
 assert.deepEqual(calls.at(-1),{month,action:'start',recipients:['T01'],title:'Бриф',minutes:10,pass:80,questions:[{text:'Изменено',options:['A','B'],correct:1}]})
})

test('an assigned test appears while reading the brief and results stay hidden until the group finishes',async()=>{
 const {raw,app,click,tick,run,modal}=await client()
 raw.materials=[brief()]
 await tick(30000)
 click('openMaterial:'+raw.materials[0].id)
 assert.doesNotMatch(app.innerHTML,/Пройти тест/)
 const q=trial()
 q.attempts[0]={id:'T01',answers:{0:0}}
 raw.quizzes=[q]
 await tick(7000)
 assert.match(app.innerHTML,/Пройти тест/)
 click('quiz:'+q.id)
 assert.doesNotMatch(app.innerHTML,/ · верно|Темы для разбора|T02/)
 click('askFinish:'+q.id)
 assert.match(modal.innerHTML,/Без ответа осталось 2 из 3/)
 click('cancel')
 q.attempts[0].submitted=raw.now
 await tick(7000)
 assert.match(app.innerHTML,/Ответы приняты/)
 assert.doesNotMatch(app.innerHTML,/ · верно|33%/)
 q.closed=raw.now
 await tick(7000)
 assert.match(app.innerHTML,/33%/)
 assert.match(app.innerHTML,/Нет ответа/)
 assert.doesNotMatch(app.innerHTML,/по группе|Темы для разбора/)
 click('back')
 assert.equal(run('page'),'material')
})

test('group review uses only scored attempts, puts questions with errors first and handles all absent',async()=>{
 const {raw,app,click,tick}=await client('ADMIN')
 const q=trial()
 raw.quizzes=[q]
 await tick(30000)
 click('quiz:'+q.id)
 assert.match(app.innerHTML,/Завершили 1 из 4/)
 assert.doesNotMatch(app.innerHTML,/Темы для разбора/)
 raw.now=q.deadline
 await tick(7000)
 assert.match(app.innerHTML,/67% <small>· 4 из 6/)
 assert.match(app.innerHTML,/<strong>2<\/strong><small>Пропуск/)
 assert.match(app.innerHTML,/<strong>1<\/strong><small>На разбор/)
 assert.ok(app.innerHTML.indexOf('Сложный')<app.innerHTML.indexOf('Простой'))
 assert.match(app.innerHTML,/пропустили вопрос — 1 из 2/)
 q.attempts=q.attempts.map(({id})=>({id,answers:{}}))
 await click('refresh')
 assert.match(app.innerHTML,/Никто не приступил/)
 assert.doesNotMatch(app.innerHTML,/NaN|undefined|0 из 0/)
})

test('a background poll cannot discard an answer or navigate back after the reader leaves',async()=>{
 const {raw,click,tick,run,calls,context}=await client()
 const q=trial()
 q.attempts=[{id:'T01',answers:{}}]
 raw.quizzes=[q]
 await tick(30000)
 click('quiz:'+q.id)
 const fetch=context.fetch
 let release
 context.fetch=()=>new Promise(resolve=>{release=resolve})
 const pending=tick(7000)
 assert.equal(run('busy'),false)
 context.fetch=fetch
 await click('option:'+q.id+':0:1')
 assert.equal(calls.at(-1).action,'answer')
 click('back')
 release({ok:true,json:async()=>project(raw,cmd)})
 await pending
 assert.equal(run('page'),'learn')
})

const coachJob=()=>({id:'00000000-0000-4000-8000-000000000003',code:'T01',day:month+'-12',due:month+'-14',topic:'Practice',note:'Review'})
test('employee waits for the report, acknowledges it, and confirms a manual Smartbol upload separately',async()=>{
 const {raw,app,calls,click,tick,modal}=await client()
 const j=coachJob()
 raw.jobs=[j]
 click('learn')
 await tick(30000)
 assert.match(app.innerHTML,/Ждём отчёт Effie/)
 assert.doesNotMatch(app.innerHTML,/Я ознакомился|Я загрузил|Прикрепить отчёт/)
 const before=calls.length
 click('read:'+j.id)
 click('uploaded:'+j.id)
 assert.equal(calls.length,before)
 raw.files=[j.id]
 await tick(30000)
 assert.match(app.innerHTML,/Скачать отчёт Effie/)
 assert.match(app.innerHTML,/Я ознакомился с отчётом/)
 assert.doesNotMatch(app.innerHTML,/Я загрузил/)
 j.read=raw.now
 await click('read:'+j.id)
 assert.deepEqual(calls.at(-1),{month,action:'confirm',job:j.id,step:'read'})
 assert.match(app.innerHTML,/Я загрузил отчёт в Smartbol/)
 click('uploaded:'+j.id)
 assert.match(modal.innerHTML,/только сохранит твою отметку/)
 click('cancel')
 assert.equal(calls.at(-1).step,'read')
 click('uploaded:'+j.id)
 j.uploaded=raw.now
 await click('markUpload:'+j.id)
 assert.deepEqual(calls.at(-1),{month,action:'confirm',job:j.id,step:'uploaded'})
 assert.match(app.innerHTML,/Сотрудник отметил загрузку/)
 assert.doesNotMatch(app.innerHTML,/Я загрузил|Срок прошёл/)
 assert.match(app.innerHTML,/1 \/ 2/)
})

test('coordinator filters overdue assignments and a selected file survives background refresh',async()=>{
 const {raw,app,calls,click,tick,context}=await client('ADMIN')
 const job=coachJob()
 raw.jobs=[job,{...job,id:'00000000-0000-4000-8000-000000000004',code:'T02',due:raw.today,topic:'Today'}]
 click('learn')
 await tick(30000)
 assert.match(app.innerHTML,/Просрочено · 1/)
 assert.match(app.innerHTML,/В работе · 2/)
 assert.match(app.innerHTML,/0 \/ 2/)
 click('coachingFilter:late')
 assert.match(app.innerHTML,/Practice/)
 assert.doesNotMatch(app.innerHTML,/Today/)
 const count=calls.length
 context.document.querySelectorAll=()=>[{files:[{}]}]
 await tick(30000)
 assert.equal(calls.length,count)
 context.document.querySelectorAll=()=>[]
 job.read=job.uploaded=raw.now
 raw.files=[job.id]
 await tick(30000)
 assert.match(app.innerHTML,/Просрочек нет/)
 assert.match(app.innerHTML,/В работе · 1/)
 assert.match(app.innerHTML,/1 \/ 2/)
})

test('coordinator uploads an individual file and assignment together, with no preselected recipient',async()=>{
 const {click,app,context,listeners,calls}=await client('ADMIN')
 click('learn')
 click('assign')
 assert.match(app.innerHTML,/Дата коучинга/)
 assert.doesNotMatch(app.innerHTML,/type="radio"[^>]*checked/)
 const file={type:'application/pdf',size:120,name:'test.pdf'}
 const base64=Buffer.from('%PDF-1.7\n'+'x'.repeat(111)).toString('base64')
 context.FileReader=class {readAsDataURL(){this.result='data:application/pdf;base64,'+base64;this.onload()}}
 const fields={document:file,to:'T02',coachDate:month+'-12',due:month+'-15',topic:'Topic',note:'Read'}
 context.FormData=class {get(k){return fields[k]}}
 const submit=()=>listeners.submit({preventDefault(){},target:{id:'assignment'}})
 file.size=5242881
 await submit()
 assert.equal(calls.length,1)
 file.size=120
 await submit()
 assert.deepEqual(calls.at(-1),{month,action:'assign',date:fields.coachDate,due:fields.due,topic:fields.topic,note:fields.note,rows:[{id:'T02'}],file:{mime:file.type,base64}})
})

test('recipient downloads the selected job through the private API and releases the object URL',async()=>{
 const {raw,tick,click,context}=await client()
 const j=coachJob()
 raw.jobs=[j]
 raw.files=[j.id]
 await tick(30000)
 const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
 let received,clicked,revoked
 context.fetch=async(url,request)=>{
  assert.deepEqual(JSON.parse(request.body),{month,action:'download',job:j.id})
  return {ok:true,json:async()=>({ok:true,role:'HOSTESS',mime:'image/png',base64:bytes.toString('base64')})}
 }
 context.document.body={append(){}}
 context.document.createElement=()=>({click(){clicked=this.download},remove(){}})
 Object.assign(context,{Blob,atob,URL:{createObjectURL(blob){received=blob;return 'blob:demo'},revokeObjectURL(url){revoked=url}}})
 await click('download:'+j.id)
 assert.equal(clicked,'Coaching-'+j.id.slice(0,8)+'.png')
 assert.equal(received.type,'image/png')
 assert.deepEqual(Buffer.from(await received.arrayBuffer()),bytes)
 await tick(60000)
 assert.equal(revoked,'blob:demo')
})

test('next January allows a plan and grade but no reports or actual threshold results',async()=>{
 const {app,run,context,click,calls,listeners}=await client('ADMIN')
 run("d.today='2026-12-28';d.revision=8;month='2027-01';d.month=month")
 click('reports')
 assert.match(app.innerHTML,/Планы на месяц/)
 assert.match(app.innerHTML,/План координатора/)
 assert.match(app.innerHTML,/name="T01grade"/)
 assert.match(app.innerHTML,/name="T01ecc"/)
 assert.doesNotMatch(app.innerHTML,/Вставить отчёт из Telegram|Срез|За день|name="date"|name="T01(gt|tg|calls|yap)"/)
 const fields={T01ecc:'326',T01meet:'60',T01ea:'18',T01h:'120',T01grade:'Мастер',T01yap:'5'}
 context.FormData=class {
  getAll(k){return k==='selected'?['T01']:[]}
  get(k){return fields[k]??null}
 }
 await listeners.submit({preventDefault(){},target:{id:'rows'}})
 assert.deepEqual(calls.at(-1),{action:'settings',month:'2027-01',revision:8,rows:[
  {id:'T01',ecc:326,meet:60,ea:18,h:120,grade:'Мастер',gt:null,tg:null,calls:null,yap:null}
 ]})
 run("month='2026-04';d.month=month;d.today='2026-04-15'")
 click('reports')
 assert.match(app.innerHTML,/Вставить отчёт из Telegram/)
 assert.match(app.innerHTML,/max="2026-04-15"/)
 click('edit:T01')
 assert.match(app.innerHTML,/name="T01yap"/)
})

test('a prior-month official cut keeps fractional hours and belongs to its reporting month, even after New Year',async()=>{
 for(const day of ['01','15','31']){
  const {raw,run,context,app,click,calls,listeners}=await client('ADMIN')
  raw.today='2027-01-'+day
  raw.now=raw.today+'T06:00:00Z'
  raw.revision=12
  raw.roster[0].reports=[
   {date:'2026-12-27',ecc:75,meet:8,ea:3,h:35,source:'official'},
   {date:'2026-12-31',ecc:4,meet:1,ea:0,h:4.5,source:'daily'},
   {date:'2027-01-01',ecc:3,meet:1,ea:1,h:6,source:'daily'}
  ]
  await run("month='2027-01';load()")
  const view=month=>project(raw,{month,action:'dashboard'}).list[0]
  const jan=view('2027-01')
  const form={month:'2026-12',date:'2026-12-31',T01ecc:'97',T01meet:'10',T01ea:'5',T01h:'39,5'}
  context.FormData=class {
   getAll(k){return k==='selected'?['T01']:[]}
   get(k){return form[k]??null}
  }
  const submit=id=>listeners.submit({preventDefault(){},target:{id}})
  await submit('month')
  click('reports')
  assert.match(app.innerHTML,/name="date"[^>]+value="2026-12-31"/)
  await submit('rows')
  const body=calls.at(-1)
  validate(body)
  assert.deepEqual(body,{month:'2026-12',action:'reports',source:'official',date:form.date,revision:12,
   rows:[{id:'T01',ecc:97,meet:10,ea:5,h:39.5}]})
  raw.roster[0].reports.push({...body.rows[0],source:body.source,date:body.date})
  const final=view('2026-12')
  assert.equal(final.cut,form.date)
  assert.deepEqual(final.current,{ecc:97,meet:10,ea:5,h:39.5})
  assert.deepEqual(final.official,final.current)
  assert.deepEqual(final.le,final.current)
  assert.deepEqual(final.forecast,final.official)
  assert.equal(final.pay.now.total,396)
  assert.deepEqual(final.pay.forecast,final.pay.now)
  assert.equal(final.risk.net,final.pay.now.total)
  assert.deepEqual(view('2027-01'),jan)
 }
})

function archiveRow(month,closed=true,ecc=100){
 const {id,settings,rates}=profile('T01',0)
 const last=new Date(Date.UTC(+month.slice(0,4),+month.slice(5),0)).toISOString().slice(0,10)
 return {month,id,closed,settings:{...settings,grade:'Мастер'},rates,
  cut:{date:last,ecc,meet:10,ea:5,h:39.5}}
}

test('personal year excludes foreign rows, hides rates and compares two confirmed months across years',()=>{
 const raw=snapshot()
 raw.archiveRows=[archiveRow('2025-12',true,90),archiveRow('2026-01'),archiveRow('2026-02',false)]
 const body=validate({action:'myYear',month:'2026-01'})
 const view=project(raw,body)
 assert.equal(view.rows.length,12)
 assert.equal(view.rows[0].actual.h,39.5)
 assert.equal(view.rows[0].change.ecc,10)
 assert.equal(view.rows[0].netChange,20)
 assert.equal(view.rows[1].change,undefined)
 assert.deepEqual(view.rows[11],{month:'2026-12',empty:true})
 assert.doesNotMatch(JSON.stringify(view),/rates|yapUnit|yapCoordinator|2025-12/)
 assert.throws(()=>validate({...body,id:'T02'}),/INVALID/)
 assert.throws(()=>validate({action:'closeMonth',month}),/INVALID/)
 assert.throws(()=>validate({action:'reopenMonth',month,revision:2,id:'T01'}),/INVALID/)
 for(const kind of ['OBSERVER','ADMIN'])assert.throws(()=>project({...raw,kind},body),/DENIED/)
 assert.throws(()=>project({...raw,archiveRows:[{...archiveRow('2026-01'),id:'T02'}]},body),/DENIED/)
 assert.throws(()=>project({...raw,archiveRows:[archiveRow('2026-12')]},body),/DENIED/)
})

test('staff can open their archive, switch years and navigate to the official month',async()=>{
 const {app,raw,click,calls}=await client()
 raw.archiveRows=[archiveRow('2026-01'),{...archiveRow('2026-03',false),cut:null}]
 assert.doesNotMatch(app.innerHTML,/Мои итоги за год|Проверить и закрыть/)
 click('card:kpi')
 assert.match(app.innerHTML,/Мои итоги за год/)
 await click('myYear:2026')
 assert.match(app.innerHTML,/Закрыто месяцев — 1 из 12/)
 assert.match(app.innerHTML,/Ждём итоговый отчёт/)
 assert.equal((app.innerHTML.match(/blankMonth/g)||[]).length,10)
 assert.doesNotMatch(app.innerHTML,/T02|askClose|askReopen|NaN|undefined/)
 raw.archiveRows=[]
 await click('myYear:2025')
 assert.equal(calls.at(-1).month,'2025-01')
 assert.equal((app.innerHTML.match(/blankMonth/g)||[]).length,12)
 raw.archiveRows=[archiveRow('2026-01')]
 await click('myYear:2026')
 raw.roster[0].reports=[{...raw.archiveRows[0].cut,source:'official'}]
 raw.period={closed:true,changedAt:raw.now}
 await click('myMonth:2026-01')
 assert.equal(calls.at(-1).month,'2026-01')
 assert.match(app.innerHTML,/По 31.01.2026 включительно/)
 assert.match(app.innerHTML,/Месяц закрыт/)
 click('card:pay')
 assert.match(app.innerHTML,/Итог по срезу/)
 assert.doesNotMatch(app.innerHTML,/Прогноз до удержаний|askReopen/)
})

test('only confirmed admin actions change period and locked forms stay unavailable',async()=>{
 const {app,modal,raw,click,calls,run}=await client('ADMIN')
 raw.today='2026-05-05';raw.now='2026-05-05T07:30:00Z'
 raw.revision=11;raw.period={closed:false,canClose:true}
 await run('load()')
 click('reports')
 assert.match(app.innerHTML,/Нужен срез/)
 assert.doesNotMatch(app.innerHTML,/askClose/)
 for(const person of raw.roster)person.reports.push(row(30,100,'official'))
 raw.roster[1].settings.gt=null
 await run('load()')
 assert.match(app.innerHTML,/Проверить и закрыть/)
 click('askClose')
 assert.match(modal.innerHTML,/пустые поля порогов или YAP у T02/)
 click('cancel')
 assert.ok(!calls.some(x=>x.action==='closeMonth'))
 click('askClose')
 raw.period={closed:true,canClose:false,changedAt:raw.now};raw.revision++
 await click('closeMonth:11')
 assert.deepEqual(calls.at(-1),{action:'closeMonth',month,revision:11})
 assert.match(app.innerHTML,/Открыть для исправлений/)
 assert.doesNotMatch(app.innerHTML,/id="rows"|Вставить отчёт/)
 click('schedule')
 assert.doesNotMatch(app.innerHTML,/id="schedule"/)
 click('askReopen')
 raw.period={closed:false,canClose:true,changedAt:raw.now};raw.revision++
 await click('reopenMonth:12')
 assert.deepEqual(calls.at(-1),{action:'reopenMonth',month,revision:12})
 assert.match(app.innerHTML,/id="rows"/)
})

test('only the coordinator can manage staff and revocation requires confirmation',async()=>{
 const {app,raw,run,click,modal,calls,context,listeners}=await client('ADMIN')
 raw.revision=20
 raw.directory=[{id:'T01',name:'Свой',team:'IQOS',connected:true},{id:'T02',name:'Другой',team:'B&B',connected:true}]
 await run('load()')
 click('team');click('staffPage')
 assert.match(app.innerHTML,/Добавить сотрудника/)
 assert.doesNotMatch(app.innerHTML,/askRetire:T01/)
 click('askRetire:T02')
 assert.match(modal.innerHTML,/Отозвать доступ/)
 click('cancel')
 assert.ok(!calls.some(v=>v.action==='archiveStaff'))
 click('askRetire:T02')
 raw.directory[1].retiredOn=month+'-15'
 raw.roster[1].retiredOn=month+'-15'
 raw.revision++
 await click('archiveStaff:T02:20')
 assert.deepEqual(calls.at(-1),{action:'archiveStaff',month,id:'T02',revision:20})
 assert.match(app.innerHTML,/askRestore:T02/)
 click('newStaff')
 const data={team:'B&B',grade:'Мастер',name:'Третий',ecc:'302',meet:'60',ea:'18',h:'120,5'}
 context.FormData=class{get(k){return data[k]}}
 raw.directory.push({id:'T05',name:'Третий Демо',team:'B&B'})
 raw.staffChanged='T05';raw.revision++
 await listeners.submit({target:{id:'addStaff'},preventDefault(){}})
 assert.deepEqual(calls.at(-1),{action:'addStaff',month,revision:21,name:'Третий',team:'B&B',grade:'Мастер',ecc:302,meet:60,ea:18,h:120.5})
 assert.match(app.innerHTML,/Третий Демо/)
 assert.ok(validate(calls.at(-1)))
 assert.throws(()=>validate({...calls.at(-1),id:'T02'}),/INVALID/)
 assert.throws(()=>validate({...calls.at(-1),role:'ADMIN'}),/INVALID/)
 assert.throws(()=>validate({...calls.at(-1),name:'<tag>'}),/INVALID/)
 assert.throws(()=>validate({action:'restoreStaff',id:'T01',revision:12,month}),/INVALID/)
 for(const role of ['HOSTESS','OBSERVER']){
  const next=snapshot(role);next.directory=raw.directory
  assert.equal(project(next,cmd).directory,undefined)
  assert.throws(()=>project(next,calls.at(-1)),/DENIED/)
  const restricted=await client(role)
  restricted.click('staffPage')
  assert.doesNotMatch(restricted.app.innerHTML,/Добавить сотрудника|В архив|Состав команды/)
 }
})

test('salary shows the official net separately from the current month projection',async()=>{
 const {app,raw,click,run}=await client()
 raw.roster[0].settings.gt=65
 await run('load()')
 assert.match(app.innerHTML,/По срезу 81 сум/)
 click('card:pay')
 assert.match(app.innerHTML,/По срезу после удержаний/)
 assert.match(app.innerHTML,/81 сум/)
 assert.match(app.innerHTML,/Прогноз на конец месяца/)
 assert.match(app.innerHTML,/252 сум/)
 raw.today='2026-05-01'
 await run('load()')
 assert.match(app.innerHTML,/Ждём итоговый отчёт/)
 assert.match(app.innerHTML,/81 сум/)
 assert.doesNotMatch(app.innerHTML,/252 сум|Прогноз на конец месяца/)
 raw.roster[0].reports.push(row(30,60,'official'))
 raw.roster[0].settings.yap=null
 raw.period={closed:true}
 await run('load()')
 assert.match(app.innerHTML,/Предварительно по срезу/)
 assert.match(app.innerHTML,/только известные удержания/)
 assert.doesNotMatch(app.innerHTML,/Итог по срезу после удержаний/)
})
