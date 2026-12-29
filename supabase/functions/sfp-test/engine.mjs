import {validateActivity,validateAttachment,activity} from './activity.mjs'
// Transport-independent validation, scoring and projection for SFP Test.
export const fields = ['ecc','meet','ea','h']
const grades = ['Базовый','Уверенный','Мастер']
const roles = ['ADMIN','HOSTESS','OBSERVER']
const uuid = x => typeof x==='string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x)
const code = x => typeof x==='string' && /^T[0-9]{2,4}$/.test(x)
function check(ok,reason='INVALID'){ if(!ok) throw Error(reason) }
const int=(x,min,max)=> Number.isSafeInteger(x) && x>=min && x<=max
const str=(s,n)=> typeof s==='string' && !!s.trim() && s.length<=n
const num=(x,max)=> Number.isFinite(x)&&x>=0&&x<=max&&Math.round(x*100)/100===x
const date=s=> typeof s==='string' && /^20\d\d-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s
export function validate(c) {
  check(c && typeof c==='object' && !Array.isArray(c))
  const extra={addStaff:['revision','name','grade','team','ecc','meet','ea','h'],archiveStaff:['revision','id'],restoreStaff:['revision','id'],
    dashboard:[],annual:[],myYear:[],closeMonth:['revision'],reopenMonth:['revision'],reports:['source','date','rows','revision'],settings:['rows','revision'],
    start:['title','minutes','pass','questions','recipients'],end:['quiz'],answer:['quiz','index','option'],finish:['quiz'],
    assign:['date','topic','note','due','rows','file'],confirm:['job','step']}
  check(typeof c.month==='string' && /^20\d\d-(0[1-9]|1[012])$/.test(c.month))
  check(typeof c.action==='string')
  const custom=validateActivity(c,{code,date,uuid,int,str,num})
  if(custom)return custom
  check(Object.hasOwn(extra,c.action))
  check(Object.keys(c).every(k=>['month','action',...extra[c.action]].includes(k)))
  if(['closeMonth','reopenMonth','addStaff','archiveStaff','restoreStaff'].includes(c.action))check(int(c.revision,1,Number.MAX_SAFE_INTEGER))
  if(['archiveStaff','restoreStaff'].includes(c.action))check(code(c.id)&&c.id!=='T01')
  if(c.action==='addStaff'){
    check(str(c.name,48)&&c.name.trim().length>=2&&!/[<>/\x00-\x1f\x7f]/.test(c.name))
    check(['IQOS','B&B'].includes(c.team)&&grades.includes(c.grade))
    check(['ecc','meet','ea'].every(k=>int(c[k],1,100000))&&num(c.h,744)&&c.h>0)
  }
  if (['reports','settings','assign'].includes(c.action)) {
    check(Array.isArray(c.rows)&&int(c.rows.length,1,100)&&new Set(c.rows.map(x=>x?.id)).size===c.rows.length)
    if(c.action!=='settings')check(date(c.date)&&c.date.startsWith(c.month+'-'))
    if(c.action!=='assign')check(int(c.revision,1,Number.MAX_SAFE_INTEGER))
    if(c.action==='reports')check(['manual','telegram','official'].includes(c.source))
    if(c.action==='assign'){
      check(str(c.topic,120)&&str(c.note,1500)&&date(c.due)&&c.due>=c.date)
      if(Object.hasOwn(c,'file')){
        check(c.rows.length===1&&c.file&&Object.keys(c.file).every(k=>['mime','base64'].includes(k)))
        validateAttachment(c.file)
      }
    }
    for (const row of c.rows) {
      check(code(row?.id))
      if(c.action==='assign') continue
      const plan=c.action==='settings'
      check(['ecc','meet','ea'].every(k=>int(row[k],plan?1:0,100000)))
      check(num(row.h,plan?744:c.source==='official'?+c.date.slice(8)*24:24))
      if(plan)check(row.h>0 && grades.includes(row.grade)&&['gt','tg','calls'].every(k=>row[k]===null||num(row[k],100))&&(row.yap===null||int(row.yap,0,1000)))
    }
  }
  if (c.action==='start') {
    check(str(c.title,100)&&int(c.minutes,1,120)&&int(c.pass,1,100))
    check(Array.isArray(c.recipients)&&int(c.recipients.length,1,100)&&c.recipients.every(code)&&new Set(c.recipients).size===c.recipients.length)
    check(Array.isArray(c.questions)&&int(c.questions.length,1,40))
    for(const q of c.questions){
      check(str(q?.text,500)&&Array.isArray(q.options)&&int(q.options.length,2,6)&&q.options.every(o=>str(o,220)))
      check(new Set(q.options.map(o=>o.trim().toLowerCase())).size===q.options.length&&int(q.correct,0,q.options.length-1))
    }
  }
  if(['end','answer','finish'].includes(c.action))check(uuid(c.quiz))
  if(c.action==='answer')check(int(c.index,0,39)&&int(c.option,0,5))
  if(c.action==='confirm')check(uuid(c.job)&&['read','uploaded'].includes(c.step))
  return c
}
const vector=fn=>Object.fromEntries(fields.map(k=>[k,Math.round(fn(k)*100)/100]))
const pick=x=>vector(k=>x[k])
const sum=rows=>vector(k=>rows.reduce((a,r)=>a+r[k],0))
const diff=(a,b)=>vector(k=>a[k]-b[k])
// At month end there are no days left to project. Keep the reported hours exactly.
const le=(v,n,days)=>n===days?pick(v):vector(k=>k==='ea'?+(v[k]*(days/n)).toFixed(1):Math.round(v[k]*(days/n)))
export function salary(v,p,g){
  const r=k=>p[k]>0?v[k]/p[k]:0
  const uncappedEa=r('ecc')>=1 && r('meet')>=1
  const bonus=r('ecc')>=1?g.bonus:0
  const pay=k=>Math.min(r(k),k==='ea'&&uncappedEa?Infinity:1.5)*g[k]
  return {total:Math.round(pay('h')+pay('ecc')+pay('meet')+pay('ea')+bonus),bonus,uncappedEa}
}
export function risks(p,amount,admin,rates){
  const fail=['gt','tg','calls'].filter((k,i)=>p[k]!=null&&p[k]<[80,30,50][i])
  const over=Math.max(0,(p.yap??0)-2)
  const summary={fail,over,pct:10*fail.length}
  if (amount!=null){
    summary.yapFine=over*rates.yapUnit
    summary.totalFine=summary.yapFine+Math.round(amount*0.1)*fail.length
    summary.net=Math.max(0,amount-summary.totalFine)
  }
  if(admin)summary.coordinatorFine=over?rates.yapCoordinator:0
  return summary
}
function card(person,role,month,today) {
  const {id,name,team,settings:p,reports}=person
  const days=new Date(Date.UTC(+month.slice(0,4),+month.slice(5),0)).getUTCDate()
  const n=month<today.slice(0,7)?days:month===today.slice(0,7)?+today.slice(8):0
  const rows=reports.filter(r=>r.date.startsWith(month+'-')&&r.date<=today)
  const daily=rows.filter(r=>r.source==='daily')
  const cut=rows.filter(r=>r.source==='official').sort((a,b)=>b.date.localeCompare(a.date))[0]
  const before=daily.filter(r=>cut&&r.date<=cut.date)
  const after=sum(daily.filter(r=>!cut||r.date>cut.date))
  const current=cut?sum([cut,after]):after
  const official=cut?pick(cut):null
  const forecast=cut?le(cut,+cut.date.slice(8),days):null
  const out={id,name,team,settings:p,plan:pick(p),current,le:n?le(current,n,days):null,
    group:sum(daily),official,forecast,cut:cut?.date??null,after,before:sum(before),daysBefore:before.length,
    delta:before.length?diff(cut,sum(before)):null,reportCount:daily.length,
    lastTelegram:daily.filter(r=>['telegram','text'].includes(r.origin)).map(r=>r.time).sort().at(-1)??null}
  if(role!=='OBSERVER'){
    if(cut){
      const now=salary(official,p,person.rates)
      out.pay={now,forecast:salary(forecast,p,person.rates),
        atCut:risks(p,now.total,role==='ADMIN',person.rates),
        incomplete:['gt','tg','calls','yap'].some(k=>p[k]==null)}
    }
    out.history=person.history.map(h=>({...h,delta:h.before&&h.kind!=='settings'?diff(h.after,h.before):null}))
    if(role==='ADMIN')out.reports=rows
  }
  out.risk=risks(p,out.pay?.forecast.total,role==='ADMIN',person.rates)
  return out
}
function exam(q,role,own,now){
  const closed=!!q.closed||Date.parse(now)>=Date.parse(q.deadline)
  const admin=role==='ADMIN'
  const attempts=q.attempts.filter(a=>admin||a.id===own).map(a=>{
    const finished=closed||!!a.submitted
    const stat={id:a.id,done:finished,count:Object.keys(a.answers).length,submitted:a.submitted}
    if(!admin)stat.answers=a.answers
    if(closed&&!stat.count)stat.absent=true
    if(!stat.absent&&finished&&(closed||admin)){
      stat.right=q.questions.filter((v,i)=>a.answers[i]===v.correct).length
      stat.score=Math.round(100*stat.right/q.questions.length)
      stat.passed=stat.right*100>=q.pass*q.questions.length
    }
    return stat
  })
  if(!admin)check(attempts.length===1,'DENIED')
  return {id:q.id,title:q.title,deadline:q.deadline,opened:q.opened,pass:q.pass,closed,closedAt:closed?(q.closed||q.deadline):null,attempts,
    questions:q.questions.map(({text,options,correct},i)=>({text,options,...(admin||closed?{correct}:{}),
      ...(admin&&closed?{wrong:q.attempts.filter(a=>Object.keys(a.answers).length&&a.answers[i]!==correct).length}:{})}))}
}
// Return only display values for the signed-in employee. No rates or identifiers.
function personalYear(raw,c){
  const {kind,own,today,archiveRows}=raw
  check(kind==='HOSTESS'&&code(own)&&date(today)&&Array.isArray(archiveRows)&&archiveRows.length<=13,'DENIED')
  const year=c.month.slice(0,4)
  const calendar=new Map()
  for(const x of archiveRows){
    const {month,closed,cut,settings:p,rates}=x
    check(x.id===own&&date(month+'-01')&&!calendar.has(month)&&p&&rates,'DENIED')
    check(!cut||(date(cut.date)&&cut.date.startsWith(month+'-')&&cut.date<=today),'DENIED')
    const last=new Date(Date.UTC(+month.slice(0,4),+month.slice(5),0)).toISOString().slice(0,10)
    check(!closed||(cut?.date===last&&last<today),'DENIED')
    const actual=cut?pick(cut):null
    const amount=cut?salary(actual,p,rates).total:null
    const net=cut?risks(p,amount,false,rates).net:null
    calendar.set(month,{month,closed:!!closed,grade:p.grade,plan:pick(p),actual,cut:cut?.date??null,
      incomplete:['gt','tg','calls','yap'].some(k=>p[k]==null),net})
  }
  const rows=Array.from({length:12},(_,i)=>{
    const month=year+'-'+String(i+1).padStart(2,'0')
    const current=calendar.get(month)
    if(!current)return {month,empty:true}
    const previous=calendar.get(i?year+'-'+String(i).padStart(2,'0'):(Number(year)-1)+'-12')
    if(current.closed&&previous?.closed){
      current.change=diff(current.actual,previous.actual)
      if(!current.incomplete&&!previous.incomplete)current.netChange=current.net-previous.net
    }
    return current
  })
  // Preserve the single-profile check at the private lab proxy.
  return {ok:true,role:kind,year,today,list:[{id:own}],rows}
}
export function project(raw,c) {
  if (raw?.error)throw Error(raw.error)
  const role=raw?.kind
  check(roles.includes(role),'DENIED')
  if(c.action==='myYear')return personalYear(raw,c)
  if(['closeMonth','reopenMonth','addStaff','archiveStaff','restoreStaff'].includes(c.action))check(role==='ADMIN','DENIED')
  if(c.action==='download'){
    check(role!=='OBSERVER'&&raw.base64&&raw.mime,'DENIED')
    return {ok:true,role,base64:raw.base64,mime:raw.mime}
  }
  if(c.action==='annual'){
    check(role==='ADMIN','DENIED')
    return {ok:true,role,year:c.month.slice(0,4),rows:raw.yearRows}
  }
  const {today,now,roster,own}=raw
  check(Array.isArray(roster)&&date(today)&&Number.isFinite(Date.parse(now)),'DENIED')
  if(role==='HOSTESS')check(code(own)&&roster.length<=1&&roster.every(x=>x.id===own),'DENIED')
  const data={ok:true,role,month:c.month,today,now,list:roster.map(p=>card(p,role,c.month,today))}
  if(raw.period)data.period={closed:raw.period.closed===true,changedAt:raw.period.changedAt??null,canClose:role==='ADMIN'&&raw.period.canClose===true}
  if(role==='ADMIN'){
    data.revision=raw.revision
    if(int(raw.waitingForPlan,0,1000000))data.waitingForPlan=raw.waitingForPlan
    if(raw.directory){
      data.directory=raw.directory.map(x=>{
        check(code(x.id)&&typeof x.name==='string'&&['IQOS','B&B'].includes(x.team),'INVALID')
        return {id:x.id,name:x.name,team:x.team,retiredOn:x.retiredOn||null,connected:x.connected===true}
      })
      if(code(raw.staffChanged))data.staffChanged=raw.staffChanged
    }
    for(const row of data.list)row.retiredOn=raw.roster.find(x=>x.id===row.id)?.retiredOn||null
  }
  if(role!=='OBSERVER'){
    data.jobs=(raw.jobs??[]).filter(j=>role==='ADMIN'||j.code===own)
    data.quizzes=(raw.quizzes??[]).map(q=>exam(q,role,own,now))
  }
  activity(raw,data)
  if(c.action==='preview'){
    check(role==='ADMIN','DENIED')
    data.parsed=c.values
  }
  return data
}
