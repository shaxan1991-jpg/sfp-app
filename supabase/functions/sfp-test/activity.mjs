// Parse only labelled cumulative daily metrics. Missing fields remain missing.
const invalid=()=>{throw Error('INVALID')}
const check=ok=>{if(!ok)invalid()}
export function parseReport(raw){
 if(typeof raw!=='string'||!raw.trim()||raw.length>4096)invalid()
 let line=raw.normalize('NFKC').toLowerCase()
 .replace(/час(?:а|ов|ы)?|соат(?:лар)?|hours?|часики/gu,' hours ')
 .replace(/[еёсамиот]/gu,c=>({'е':'e','ё':'e','с':'c','а':'a','м':'m','и':'i','о':'o','т':'t'})[c])
 .replace(/\b(?:ecc\s*(?:to|в|→|->)\s*)?(?:me+t|mit)\b/g,'meet')
 .replace(/(\d)\s*(?:ч|h)(?=$|[^\p{L}])/gu,'$1 h')
 // Common trailing unit in "Часы 6 ч".
 .replace(/(hours\s*[:=]?\s*\d+(?:[.,:]\d+)?)\s+h\b/g,'$1')
 const matches=Array.from(line.matchAll(/(?<![\p{L}\d])(ecc|meet|ea|hours|h|ч)(?!\p{L})/gu))
 const values={}
 for(let i=0;i<matches.length;i++){
   const m=matches[i], key=['hours','h','ч'].includes(m[1])?'h':m[1]
   let s=line.slice(m.index+m[0].length,matches[i+1]?.index).trim().replace(/^[:=]\s*/,'')
   if(!s)continue
   if(/^[-–—]\s+\d/.test(s))s=s.replace(/^[-–—]\s+/,'')
   const token=s.match(/^([-–—]|\d+(?:[.,:]\d+)?)(?=$|[\s,;|/•.!✅])/u)?.[1]
   if(!token){if(/^[\d+\-–—]/.test(s))invalid();continue}
   let v
   if(/^[-–—]$/.test(token))v=0
   else if(token.includes(':')){
    const [h,min]=token.split(':')
    check(key==='h'&&min.length===2&&Number(min)<60)
    v=Math.round((Number(h)+Number(min)/60)*100)/100
   }else v=Number(token.replace(',','.'))
   check(Number.isFinite(v)&&v>=0&&(key==='h'?v<=24&&Math.round(v*100)/100===v:Number.isSafeInteger(v)&&v<=100000))
   values[key]=v
 }
 check(Object.keys(values).length>0)
 return values
}
// The local reporting day and the visit day close at different times.
const samarkand=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tashkent',year:'numeric',month:'2-digit',day:'2-digit'})
export const workDate=(seconds,event='visit')=>samarkand.format((seconds-(event==='report'?3600:7200))*1000)
export function telegramEvent(update,bot,group){
 const m=update?.edited_message||update?.message
 if(!/^\d{5,15}$/.test(bot)||!/^-\d+$/.test(group)||!m||String(m.chat?.id)!==group||!['group','supergroup'].includes(m.chat?.type))return null
 const cmd=telegramCommand(update)
 if(!cmd)return null
 cmd.eventKey=bot+'/'+update.update_id
 return {principal:'tg:'+bot+':'+m.from.id,cmd}
}
// This parser has no authority to choose a Telegram principal or bind a chat.
export function telegramCommand(update){
 const m=update?.edited_message||update?.message
 if(!m)return null
 if(!Number.isSafeInteger(m.from?.id)||m.from.id<=0||m.from.is_bot||m.sender_chat||m.forward_origin||m.forward_date||m.is_automatic_forward)return null
 if(!Number.isSafeInteger(update.update_id)||!Number.isSafeInteger(m.date)||m.date<1||m.date>4102444800)return null
 const text=(m.text||m.caption||'').trim()
 const cmd={action:'hook',timestamp:m.date,updated:m.edit_date||m.date}
 if(m.location||m.venue){cmd.event=m.location?.live_period?'live':'geo'}
 else if(m.video_note||m.video)cmd.event='video'
 else if(!update.edited_message&&/^(?:начал[аи]?|начало)\s+работ[уы]\s*[.!✅]*$/iu.test(text))cmd.event='start'
 else if(!update.edited_message&&/^(?:закончил[аи]?|завершил[аи]?|конец)\s+работ[уы]\s*[.!✅]*$/iu.test(text))cmd.event='stop'
 else if(!update.edited_message&&/^(?:смена (?:точки|локации)|новая точка)[.!]*$/iu.test(text))cmd.event='move'
 else{
  try{cmd.values=parseReport(text)}catch{return null}
  if(Object.keys(cmd.values).length<2&&!/отч[её]т|итог|поправка|исправлен|закончил/iu.test(text)&&!update.edited_message)return null
  cmd.event='report'
 }
 // An edit still belongs to the original message's reporting date.
 cmd.month=workDate(m.date,cmd.event).slice(0,7)
 return cmd
}
export function validateAttachment(c){
 check(c&&typeof c==='object'&&!Array.isArray(c))
 const str=(s,n)=>typeof s==='string'&&s.length>0&&s.length<=n
 const signature={'application/pdf':'%PDF-','image/jpeg':'\xff\xd8\xff','image/png':'\x89PNG\r\n\x1a\n'}
 check(Object.hasOwn(signature,c.mime)&&str(c.base64,6990508)&&c.base64.length%4===0&&/^[a-zA-Z0-9+/]+=*$/.test(c.base64))
 let bin
 try{bin=atob(c.base64)}catch{invalid()}
 check(bin.length>=10&&bin.length<=5242880&&bin.startsWith(signature[c.mime]))
}
export function validateActivity(c,{code,date,uuid,int,str,num}){
 const extra={manager:['revision','ecc','meet','ea','h'],init:['revision'],import:['id','text','date','revision'],schedule:['id','days','revision'],
  preview:['text'],mark:['event','place'],publish:['title','body','category','audience'],archive:['article'],readArticle:['article'],seen:['through'],attach:['job','mime','base64'],download:['job']}
 const a=c.action
 if(!Object.hasOwn(extra,a))return null
 check(Object.keys(c).every(k=>['month','action',...extra[a]].includes(k)))
 if(extra[a].includes('revision'))check(int(c.revision,1,Number.MAX_SAFE_INTEGER))
 if(extra[a].includes('id'))check(code(c.id))
 if(a==='manager')check(['ecc','meet','ea'].every(k=>int(c[k],1,1000000))&&num(c.h,9999)&&c.h>0)
 if(a==='schedule'){
   check(Array.isArray(c.days)&&int(c.days.length,1,31)&&new Set(c.days.map(x=>x?.date)).size===c.days.length)
   for(const day of c.days){
    check(date(day?.date)&&day.date.startsWith(c.month+'-')&&typeof day.off==='boolean')
    if(!day.off)check(typeof day.start==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(day.start)&&num(day.h,24)&&day.h>0&&typeof day.place==='string'&&day.place.length<=90)
   }
 }
 if(a==='mark')check(['start','move','stop'].includes(c.event)&&typeof c.place==='string'&&c.place.length<=90)
 if(a==='import'||a==='preview'){
  const values=parseReport(c.text)
  if(a==='preview')return {action:a,month:c.month,values}
  check(date(c.date)&&c.date.startsWith(c.month+'-'))
  const {text,...rest}=c
  return {...rest,event:'report',values}
 }
 if(a==='publish')check(str(c.title,120)&&str(c.body,24000)&&['standard','brief','course'].includes(c.category)&&['all','IQOS','B&B'].includes(c.audience))
 if(a==='readArticle'||a==='archive')check(uuid(c.article))
 if(a==='seen')check(int(c.through,1,Number.MAX_SAFE_INTEGER))
 if(a==='attach'||a==='download')check(uuid(c.job))
 if(a==='attach')validateAttachment(c)
 return c
}
const ceilTenth=x=>Math.max(0,Math.ceil(x*10-1e-9)/10)
export function pace(person,row,ops,raw){
 const reports=person.reports.filter(v=>v.source==='daily')
 const shifts=ops.schedule||[],visits=ops.visits||[]
 const end=raw.workday||raw.today
 const remaining=shifts.filter(s=>s.date>=end&&(!row.cut||s.date>row.cut)).map(s=>{
  if(s.date>end)return s.h
  const today=visits.filter(v=>v.date===end)
  const completed=reports.find(r=>r.date===end)
  const worked=today.reduce((n,v)=>n+Math.max(0,Date.parse(v.end||raw.now)-Date.parse(v.start))/3600000,0)
  return Math.max(0,s.h-Math.max(completed?.h||0,worked))
 }).filter(h=>h>=0.005)
 const hours=Math.round(remaining.reduce((a,b)=>a+b,0)*100)/100
 const result={hours,shifts:remaining.length}
 for(const k of ['ecc','meet','ea','h']){
  const left=Math.round(Math.max(0,row.plan[k]-row.current[k])*100)/100
  result[k]={left,perShift:remaining.length?ceilTenth(left/remaining.length):null,perHour:hours?ceilTenth(left/hours):null}
 }
 return result
}
export function activity(raw,data){
 if(data.role==='OBSERVER')return
 const admin=data.role==='ADMIN'
 data.workday=raw.workday||raw.today
 for(const row of data.list){
  const person=raw.roster.find(p=>p.id===row.id)
  const ops=raw.ops?.find(x=>x.id===row.id)||{}
  row.schedule=ops.schedule||[]
  row.visits=ops.visits||[]
  row.signals=ops.signals||[]
  row.pending=ops.pending||[]
  row.grades=ops.grades||[]
  row.pace=pace(person,row,ops,raw)
  row.days=person.reports.filter(x=>x.source==='daily').map(({date,h,origin})=>({date,h,origin}))
  row.cutTime=person.reports.find(r=>r.source==='official'&&r.date===row.cut)?.time||null
 }
 data.materials=(raw.materials||[]).map(x=>({...x,read:x.read.filter(a=>admin||a.id===raw.own)}))
 data.files=(raw.files||[]).filter(id=>data.jobs.some(j=>j.id===id))
 data.messages=admin?[]:raw.messages||[]
 if(admin)data.manager=raw.manager
}
