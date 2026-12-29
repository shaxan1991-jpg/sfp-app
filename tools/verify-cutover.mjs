// Compare two independently exported, private snapshots without network calls.
// Run locally with node tools/verify-cutover.mjs < private-comparison.json
// Never put snapshots, credentials or salary data into the repository.
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

const id=v=>typeof v==='string'&&/^[1-9][0-9]{4,15}$/.test(v)
const str=v=>typeof v==='string'&&v.trim().length>0
const roles=new Set(['ADMIN','HOSTESS','OBSERVER'])
const month=v=>typeof v==='string'&&/^20\d\d-(0[1-9]|1[0-2])$/.test(v)
const validDate=v=>typeof v==='string'&&/^20\d\d-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v
const safeInt=v=>Number.isSafeInteger(v)&&v>=0
const count=v=>safeInt(v)&&v<=100000
const decimal=(v,cap)=>Number.isFinite(v)&&v>=0&&v<=cap&&Math.round(v*100)/100===v
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v
const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b))
export function preflight(data){
 const issues=new Set()
 const warn=s=>issues.add(s)
 const check=(v,s)=>{if(!v)warn(s)}
 const snapshots=[]
 for(const side of ['source','target']){
  const x=data?.[side]
  if(!x||typeof x!=='object'){warn('MISSING_EXPORT');continue}
  check(id(x.botId)&&typeof x.groupId==='string'&&/^-[1-9][0-9]{3,15}$/.test(x.groupId),'BOT_OR_GROUP')
  check(x.mode==='production'&&x.demoProfiles===0&&x.labEnabled===false,'DEMO_OR_UNVERIFIED_MODE')
  check(safeInt(x.lastUpdate)&&x.lastUpdate>0&&validDate(x.through),'MISSING_WATERMARK')
  const members=new Map(),users=new Set(),periods=new Map(),daily=new Map()
  let owners=0,staff=0
  for(const row of Array.isArray(x.people)?x.people:[]){
   if(!row||!str(row.employeeKey)||row.employeeKey!==row.employeeKey.trim()||!roles.has(row.role)||typeof row.active!=='boolean'){warn('IDENTITY');continue}
   if(members.has(row.employeeKey))warn('DUPLICATE_PROFILE')
   if(row.active||row.telegramId!=null){
    if(!id(row.telegramId))warn('MISSING_TELEGRAM')
    if(users.has(row.telegramId))warn('DUPLICATE_ACCOUNT')
    users.add(row.telegramId)
   }
   if(row.active){
    if(row.role==='ADMIN')owners++
    if(row.role==='HOSTESS'){staff++;check(str(row.team),'MISSING_TEAM')}
   }else check(row.accessRevoked===true,'ARCHIVED_ACCESS')
   members.set(row.employeeKey,row)
  }
  check(owners>0&&staff>0,'EMPTY_ROSTER_OR_ADMIN')
  for(const r of Array.isArray(x.periods)?x.periods:[]){
   if(!r||!month(r.month)||members.get(r.employeeKey)?.role!=='HOSTESS'){warn('ORPHAN_MONTH');continue}
   const key=r.employeeKey+'/'+r.month
   if(periods.has(key))warn('DUPLICATE_MONTH')
   periods.set(key,r)
   check(str(r.grade)&&str(r.ratesVersion)&&typeof r.closed==='boolean','MISSING_GRADE_OR_STATE')
   check(['ecc','meet','ea'].every(k=>count(r.plan?.[k])&&r.plan[k]>0)
     &&decimal(r.plan?.hours,744)&&r.plan.hours>0,'INVALID_PLAN')
   check(['gt','tg','calls'].every(k=>r[k]===null||decimal(r[k],100))
     &&(r.yap===null||(safeInt(r.yap)&&r.yap<=1000)),'MISSING_THRESHOLDS')
   if(r.cut===null)check(r.net===null&&!r.closed,'MISSING_CUT')
   else check(validDate(r.cut)&&r.cut.startsWith(r.month+'-')&&r.cut<=x.through&&safeInt(r.net),'CUTOFF_OR_PAY')
  }
  for(const m of members.values())if(m.role==='HOSTESS'&&m.active)check(periods.has(m.employeeKey+'/'+String(x.through).slice(0,7)),'NO_ACTIVE_PLAN')
  for(const r of Array.isArray(x.reports)?x.reports:[]){
   if(!r||!validDate(r.day)||r.day>x.through||!['daily','official'].includes(r.source)){warn('BAD_REPORT');continue}
   if(!str(r.employeeKey)||!members.has(r.employeeKey))warn('ORPHAN_REPORT')
   const p=periods.get(r.employeeKey+'/'+r.day.slice(0,7))
   if(!p)warn('ORPHAN_REPORT')
   const key=r.employeeKey+'/'+r.day+'/'+r.source
   if(daily.has(key))warn('DUPLICATE_REPORT')
   daily.set(key,r)
   check(['ecc','meet','ea'].every(k=>count(r[k]))&&decimal(r.hours,24*(r.source==='daily'?1:+r.day.slice(8))),'BAD_METRICS')
   if(r.source==='official')check(p?.cut&&p.cut>=r.day,'LATEST_CUT')
  }
  for(const r of periods.values()){
   if(r.cut)check(daily.has(r.employeeKey+'/'+r.cut+'/official'),'NO_OFFICIAL_ROW')
   if(r.closed)check(r.cut===new Date(Date.UTC(+r.month.slice(0,4),+r.month.slice(5),0)).toISOString().slice(0,10),'INCOMPLETE_CLOSED_PERIOD')
  }
  check(daily.size>0&&periods.size>0,'MISSING_HISTORY')
  snapshots.push({members,periods,daily})
 }
 if(snapshots.length===2){
  for(const field of ['botId','groupId','lastUpdate','through'])check(data.source[field]===data.target[field],'MISMATCH_'+field)
  for(const kind of ['members','periods','daily']){
   const a=snapshots[0][kind],b=snapshots[1][kind]
   check(a.size===b.size&&[...a].every(([k,v])=>same(v,b.get(k))),'MISMATCH_'+kind)
  }
 }
 for(const flag of ['backupRestored','rollbackRehearsed','tokenRotated','phoneRolesChecked','deliveryReplayChecked','pendingQueueReconciled','testAccessDisabled','ownerApproved'])
  check(data?.checks?.[flag]===true,'CHECK_'+flag)
 return {decision:issues.size?'STOP':'REVIEW',issues:[...issues],people:snapshots[0]?.members.size??0,reports:snapshots[0]?.daily.size??0}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const summary=preflight(JSON.parse(readFileSync(0,'utf8')))
  console.log(JSON.stringify(summary))
  if(summary.decision==='STOP')process.exitCode=2
 }catch{console.error('STOP: invalid or missing input');process.exitCode=2}
}
