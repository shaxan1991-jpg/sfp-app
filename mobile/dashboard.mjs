const endpoint='https://kwkgimpljhavmfswjlsy.supabase.co/functions/v1/sfp-mobile'
const metrics={ecc:'ECC',meet:'Meet',ea:'EA',hours:'Часы'}
const keys=Object.keys(metrics)
const esc=s=>String(s??'—').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const fmt=n=>Number.isFinite(n)?n.toLocaleString('ru-RU',{maximumFractionDigits:2}):'—'
const pct=(a,b)=>a!=null&&b>0?' · '+fmt(Math.round(a*1000/b)/10)+'%':''
const stamp=d=>d?esc(d.split('-').reverse().join('.')):'—'
const short=d=>stamp(d).slice(0,5)
const row=(a,b,cls='')=>`<div class="row ${cls}"><span>${a}</span><span>${b}</span></div>`
const dateOf=(m,offset,day=1)=>new Date(Date.UTC(+m.slice(0,4),+m.slice(5)-1+offset,day)).toISOString().slice(0,10)
export const shiftMonth=(m,offset)=>dateOf(m,offset).slice(0,7)
const last=m=>dateOf(m,1,0)
const title=m=>['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'][+m.slice(5)-1]+' '+esc(m.slice(0,4))
const total=(cards,key,k)=>cards.length&&cards.every(c=>Number.isFinite(c[key]?.[k]))?cards.reduce((n,c)=>n+c[key][k],0):null
function pace(m,today){
 const days=Number(last(m).slice(-2)),elapsed=m===today.slice(0,7)?Number(today.slice(-2)):days
 return {days,elapsed,live:elapsed<days,factor:days/elapsed}
}
function monthStatus(data){
 const {cards,month:m,manage}=data
 const n=cards.filter(c=>c.plan).length,prior=cards.filter(c=>!c.plan&&manage?.team?.some(p=>p.code===c.code&&p.prior)).length
 const daily=cards.reduce((s,c)=>s+(c.dailyCount||0),0)
 const draft=cards.reduce((s,c)=>s+(c.draftDays?.length||0),0)
 const cuts=cards.filter(c=>c.official).length
 return `<article class="overview"><h2>${title(m)} · Данные</h2>
 ${row('Планы',n+' из '+cards.length,n<cards.length?'gold':'mint')}
 ${row('Официальные срезы',cuts+' из '+cards.length)}
 ${row('Полные дневные отчёты',fmt(daily))}${draft?row('Неполные отчёты',fmt(draft),'gold'):''}
 ${prior?'<p>Можно взять планы за прошлый месяц для '+prior+' из '+cards.length+' и проверить их перед сохранением.</p>':''}
 ${manage&&n<cards.length?'<button class="primary" data-mode="plans">Открыть планы</button>':''}
 ${!n&&m>'2026-12'?'<button class="all prevmonth" data-step="-1">'+title(shiftMonth(m,-1))+'</button>':''}</article>`
}
function ranking(data,metric){
 const {cards,month:m,today}=data
 const k=keys.includes(metric)?metric:'ecc'
 const {live,factor}=pace(m,today)
 const ranked=cards.map((c,i)=>({i,c,v:c.current?.[k],p:c.plan?.[k]}))
  .filter(r=>Number.isFinite(r.v)&&Number.isFinite(r.p)&&r.p>0)
  .map(r=>({...r,score:r.v/r.p})).sort((a,b)=>b.score-a.score)
 const behind=ranked.filter(r=>r.v*factor<r.p).length
 const tabs=keys.map(key=>`<button data-rank="${key}" aria-pressed="${k===key}">${metrics[key]}</button>`).join('')
 let pos=0
 const items=ranked.map(({i,c,v,p,score},j)=>{
  if(!j||score!==ranked[j-1].score)pos=j+1
  const msg=v>=p?'План выполнен':'Осталось '+fmt(p-v)
  const warn=v*factor<p
  return `<button class="item" data-person="${i}"><span class="rank">${pos}</span><span class="person">${esc(c.name)}<small>${fmt(v)} / ${fmt(p)} · ${msg}</small></span>
    <span class="score ${warn?'gold':v>=p?'mint':'blue'}">${pct(v,p).slice(3)}${live?'<small>LE '+fmt(v*factor)+'</small>':''}</span></button>`
 }).join('')
 return `<article class="analysis"><h2>Рейтинг по ${k==="hours"?"часам":metrics[k]}</h2><p>По проценту выполнения плана. Учитываем срез и полные отчёты после него. Без среза берём полные отчёты за месяц.</p>
 <nav aria-label="Показатель рейтинга">${tabs}</nav>
 ${ranked.length?row(live?'Прогноз ниже плана':'Ниже плана',behind+' из '+ranked.length,behind?'gold':'mint'):'<p>Для рейтинга нужны план и факт.</p>'}
 ${ranked.length<cards.length?'<p>Без плана или факта · '+(cards.length-ranked.length)+'</p>':''}
 ${live&&ranked.length?'<p>LE — прогноз к концу месяца по среднему темпу с 1-го числа, включая сегодня.</p>':''}
 ${items}</article>`
}
function detailPay(p){
 const fields=[['gt',80,'GT'],['tg',30,'TG'],['calls',50,'Звонки']]
 const failed=fields.filter(([k,min])=>Number.isFinite(p[k])&&p[k]<min)
 const penalty=Number.isFinite(p.deductions)&&Number.isFinite(p.yapFine)?p.deductions-p.yapFine:null
 return row('До удержаний',fmt(p.gross))+row('В том числе бонус',fmt(p.bonus))+
 row('Удержания',fmt(p.deductions))+row('За пороги',fmt(penalty))+
 (failed.length?'<p class="gold">'+failed.map(([k,min,label])=>label+' '+fmt(p[k])+'% при пороге '+min+'%').join(' · ')+'</p>':'')+
 row('За YAP',fmt(p.yapFine))+row('<b>После удержаний</b>',fmt(p.net),'mint')
}
function januaryForecast(data,people,team){
 const items=people.map(c=>{
  const x=data.extra?.[c.code],t=x?.thresholds,f=c.official
  const plan=keys.every(k=>Number.isFinite(c.plan?.[k])&&c.plan[k]>0)
  const day=f?.day?.startsWith(data.month+'-')&&f.day<=data.today?f.day:null
  const cut=day&&keys.every(k=>Number.isFinite(f[k])&&f[k]>=0)
  const thresholds=['gt','tg','calls'].every(k=>Number.isFinite(t?.[k])&&t[k]>=0&&t[k]<=100)&&Number.isSafeInteger(t?.yap)&&t.yap>=0
  const missing=[!plan&&'план',!cut&&'официальный срез',!thresholds&&'пороги и YAP'].filter(Boolean)
  const p=x?.forecast
  const valid=!missing.length&&p?.rules==='2026-12'&&p.cut===day&&['gross','bonus','deductions','net','yapFine'].every(k=>Number.isSafeInteger(p[k])&&p[k]>=0)
  return {c,day,plan,cut,thresholds,missing,p:valid?p:null}
 })
 const latest=items.map(r=>r.day).filter(Boolean).sort().at(-1)
 const eligible=items.filter(r=>r.p&&r.day===latest)
 const sum=k=>eligible.reduce((n,r)=>n+r.p[k],0)
 const count=k=>items.filter(r=>r[k]).length
 const reason=r=>r.missing.length?'Нужны данные · '+r.missing.join(', '):r.day!==latest?'Другой срез · '+short(r.day):'Расчёт недоступен. Проверьте грейд и данные среза.'
 const finalDay=latest===last(data.month)
 let html='<article class="overview"><h2>'+(finalDay?'Оценка за январь':'Прогноз зарплаты · LE')+'</h2><p class="gold">По правилам декабря 2026. Сумма к выплате не утверждена.</p>'
 if(eligible.length){
  html+='<p>Официальный срез по '+stamp(latest)+'. '+(finalDay?'':'Прогноз на 31 января при том же темпе, порогах и YAP. ')+'Суммы в сумах.</p>'
  if(team)html+=row(eligible.length<items.length?'Частичный прогноз':'Учтено сотрудников',eligible.length+' из '+items.length,eligible.length<items.length?'gold':'')
  html+=row('<b>После удержаний</b>',fmt(sum('net')),'mint')+
   '<details><summary>Как получилась сумма</summary>'+row('До удержаний',fmt(sum('gross')))+row('В том числе бонус',fmt(sum('bonus')))+row('За пороги',fmt(sum('deductions')-sum('yapFine')))+row('За YAP',fmt(sum('yapFine')))+'</details>'
 }else html+=team?'<p>Пока нет полного набора данных для прогноза на одну дату.</p>':'<p>'+reason(items[0])+'</p>'
 if(team&&eligible.length<items.length){
  html+='<hr><h2>Готовность данных</h2>'+[['plan','Планы'],['cut','Официальные срезы'],['thresholds','Пороги и YAP']].map(([key,label])=>row(label,count(key)+' из '+items.length)).join('')
  if(data.manage&&count('plan')<items.length)html+='<button class="primary" data-mode="plans">Открыть планы января</button>'
 }
 html+='</article>'
 if(!team)return html
 return html+'<h2 class="people">По сотрудникам</h2>'+items.map((r,i)=>{
  const included=r.day===latest&&r.p
  return `<button class="item" data-person="${i}"><span class="person">${esc(r.c.name)}<small>${included?'Оценка после удержаний':reason(r)}</small></span><span class="score">${included?fmt(r.p.net)+' ':''}›</span></button>`
 }).join('')
}
function forecastPay(data,people){
 if(data.month!=='2026-12'&&!people.some(c=>data.extra?.[c.code]?.forecast))return '<article><h2>Прогноз зарплаты · LE</h2><p>Для этого месяца правила расчёта пока не подтверждены.</p></article>'
 const dates=people.map(c=>c.official?.day).filter(d=>d?.startsWith(data.month+'-')).sort()
 const cut=dates.at(-1)
 if(!cut)return '<article><h2>Прогноз зарплаты · LE</h2><p>Для расчёта нужны план, официальный срез и заполненные пороги.</p></article>'
 if(cut===last(data.month))return ''
 const rows=people.map(c=>data.extra?.[c.code]?.forecast).filter(p=>p?.cut===cut&&['net','gross','bonus','deductions','yapFine'].every(k=>Number.isFinite(p[k])))
 const total=k=>rows.reduce((n,p)=>n+p[k],0)
 const past=data.month<data.today.slice(0,7)
 return `<article class="overview"><h2>${past?'Прогноз по срезу':'Прогноз зарплаты'} · LE</h2>
 <p>Срез на ${stamp(cut)}. Прогноз на ${stamp(last(data.month))}, если темп по официальным данным, пороги и YAP сохранятся. Суммы в сумах.</p>
 ${!rows.length?'<p>Прогноз недоступен. Проверьте план, пороги и наличие правил расчёта за этот месяц.</p>':
 (data.month!=='2026-12'?'<p class="gold">Оценка по правилам декабря 2026. Сумма к выплате не утверждена.</p>':'')+
 (rows.length<people.length?'<p class="gold">Частичный прогноз · '+rows.length+' из '+people.length+'.</p>':'')+
 row('После удержаний',fmt(total('net')),'mint')+
 '<details><summary>Как получился прогноз</summary>'+row('До удержаний',fmt(total('gross')))+row('В том числе бонус',fmt(total('bonus')))+row('За пороги',fmt(total('deductions')-total('yapFine')))+row('За YAP',fmt(total('yapFine')))+'</details>'}</article>`
}
function overview(cards,data,metric){
 const admin=data.role==='ADMIN', {live,factor}=pace(data.month,data.today)

 const grid=keys.map(k=>{
  const fact=total(cards,'current',k),plan=total(cards,'plan',k),official=total(cards,'official',k)
  const width=plan>0&&fact!=null?Math.min(100,fact/plan*100):null
  return `<section><div class="row"><strong>${metrics[k]}</strong><span class="${width===100?'mint':'blue'}">${pct(fact,plan).replace(' · ','')}</span></div>
  <b>${fmt(fact)} <small>/ ${fmt(plan)}</small></b>
  ${width!=null?`<div class="bar ${width===100?'mint':'blue'}"><div style="width:${width}%"></div></div>`:''}
  <small>Официально · ${fmt(official)}</small>${admin&&live&&fact!=null?'<small class="projection">LE '+fmt(fact*factor)+pct(fact*factor,plan)+'</small>':''}</section>`
 }).join('')
 const dates=[...new Set(cards.map(c=>c.official?.day))]
 const summary=dates.length===1&&dates[0]?'Срез по '+stamp(dates[0]):dates.length>1?'Даты срезов различаются':'Нет официального среза'
 const empty=cards.every(c=>!c.current&&!c.plan&&!c.official)
 const grouped=admin&&cards.every(c=>c.current&&c.plan)
 return (empty?'':`<article class="overview"><h2>Выполнение плана</h2><small>${summary}</small><div class="grid">${grid}</div>
 <p>${cards.some(c=>!c.current||!c.plan)?'Прочерк означает, что данных по команде недостаточно.':'В итог включены полные отчёты после среза. Без среза учтены все полные отчёты.'}</p></article>`)+
 (admin&&!empty?ranking(data,metric):'')+
 (grouped?`<details class="roster-list"><summary>Состав команды · ${cards.length}</summary>`:`<h2 class="people">Команда · ${cards.length}</h2>`)+
 cards.map((c,i)=>{
  const initials=String(c.name??'').trim().split(/\s+/).slice(0,2).map(w=>w[0]||'').join('')
  return `<button class="item" data-person="${i}"><span class="avatar">${esc(initials)}</span><span class="person"><strong>${esc(c.name)}</strong><small>${esc(c.team)} · ${c.official?'Срез '+short(c.official.day):'Нет среза'}</small></span>
  ${c.current?`<span class="score">ECC ${fmt(c.current.ecc)}<small>Meet ${fmt(c.current.meet)}</small></span>`:''}</button>`
 }).join('')+(grouped?'</details>':'')
}
function bar(label,value,plan,cls){
 const w=Math.min(100,Math.max(0,value/plan*100))
 return row(label,fmt(value)+pct(value,plan),cls)+(plan>0&&Number.isFinite(value)?`<div class="bar ${cls}"><div style="width:${w}%"></div></div>`:'')
}
function results(c,m,privateView,data){
 const {live,factor}=pace(m,data.today)
 const cut=c.official?.day
 let html=`<article><h2>${cut?'Срез по '+stamp(cut):'Нет официального среза'}</h2>`
 if(cut&&cut<last(m))html+='<p class="gold">Итог за весь месяц ещё не подтверждён.</p>'
 html+=`<p>Полных дневных отчётов · ${fmt(c.dailyCount)}. ${cut?'К срезу прибавлены только отчёты после него.':(c.group?'Итого по полным дневным отчётам.':'')}</p>`
 for(const [days,label] of [[c.draftDays,'Неполные отчёты'],[c.missingDays,'Смены без отчёта']]){
  if(privateView&&days?.length)html+=`<p class="gold">${label} · ${days.map(short).join(', ')}</p>`
 }
 if(!c.current&&!c.group)return html+'<p>Нет полных отчётов за месяц.</p></article>'
 return html+keys.map(k=>{
  const plan=c.plan?.[k],value=c.current?.[k]
  return '<hr>'+row('<b>'+metrics[k]+'</b>','План '+fmt(plan))+
   bar('Официально',c.official?.[k],plan,'blue')+bar('Итого',value,plan,'mint')+
   row('По дневным отчётам',fmt(c.group?.[k]))+
   (data.role==='ADMIN'&&live&&Number.isFinite(value)?row('LE по темпу за месяц',fmt(value*factor)+pct(value*factor,plan),'blue'):'')+
   (value!=null&&plan>0?(value===plan?row('План выполнен','✓','mint'):row(value>plan?'Сверх плана':'До плана',fmt(Math.abs(plan-value)),value>plan?'mint':'gold')):'')
 }).join('')+'</article>'
}
function history(x){
 return [['Официальные срезы',x.cuts],['Дневные отчёты',x.daily]].map(([label,rows])=>
  `<article><h2>${label}</h2>${rows.length?'<table><thead><tr><th>Дата</th><th>ECC</th><th>Meet</th><th>EA</th><th>Часы</th></tr></thead><tbody>'+
  rows.map(r=>'<tr><td>'+short(r.day)+'</td>'+keys.map(k=>'<td>'+fmt(r[k])+'</td>').join('')+'</tr>').join('')+'</tbody></table>':'<p>Записей нет.</p>'}</article>`).join('')
}
function salary(x,data,c){
 const t=x.thresholds
 const thresholds=`<article><h2>Пороги и YAP</h2>${t?['gt','tg','calls','yap'].map((k,i)=>row(['GT','TG','Звонки','YAP'][i],fmt(t[k])+(i<3&&t[k]!=null?'%':''))).join(''):'<p>Нет данных за месяц.</p>'}</article>`
 if(data.month==='2027-01'&&data.role==='ADMIN')return januaryForecast(data,[c],false)+thresholds
 return thresholds+`${data.role==='ADMIN'?forecastPay(data,[c]):''}
 <article><h2>Предварительный расчёт</h2><p>Только по официальным срезам. Расчёт в сумах с начала месяца. Срезы не складываются.</p>${x.pay.length?x.pay.map((p,i)=>
 `<details ${i?'':'open'}><summary>По ${stamp(p.cut)}</summary>${p.incomplete?'<p class="gold">Не все пороги заполнены. Сумма может измениться.</p>':''}
 ${data.role==='ADMIN'?detailPay(p):row('До удержаний',fmt(p.gross))+row('В том числе бонус',fmt(p.bonus))+row('Удержания',fmt(p.deductions))+row('Из них за YAP',fmt(p.yapFine))+row('<b>После удержаний</b>',fmt(p.net),'mint')}</details>`).join(''):'<p>Расчёта за этот месяц пока нет.</p>'}</article>`
}
function teamHistory({cards,extra,month}){
 return [['cuts','Официальные срезы','Каждая дата показывает итог с начала месяца.'],['daily','Дневные отчёты','В итог за день входят только полные отчёты.']].map(([key,label,note])=>{
  const days=new Map()
  cards.forEach((c,i)=>{
   for(const r of extra?.[c.code]?.[key]||[]){
    if(!r.day?.startsWith(month+'-'))continue
    if(!days.has(r.day))days.set(r.day,new Map())
    const people=days.get(r.day)
    people.set(i,people.has(i)||!keys.every(k=>Number.isFinite(r[k]))?null:r)
   }
  })
  const body=[...days.keys()].sort().reverse().map(day=>{
   const people=days.get(day),full=[...people.values()].filter(Boolean)
   const values=keys.map(k=>full.length?fmt(full.reduce((a,r)=>a+r[k],0)):'—')
   const details=[...people].map(([i,r])=>`<button class="item" data-person="${i}"><span class="person">${esc(cards[i].name)}<small>${r?keys.map(k=>metrics[k]+' '+fmt(r[k])).join(' · '):'Неполные данные'}</small></span>›</button>`).join('')
   return `<details><summary>${short(day)} · Учтено ${full.length} из ${cards.length}${people.size>full.length?'<small class="gold"> · Проверить '+(people.size-full.length)+'</small>':''}
    <span class="daily-grid">${keys.map((k,j)=>'<span><small>'+metrics[k]+'</small>'+values[j]+'</span>').join('')}</span></summary>${details}</details>`
  }).join('')
  return `<article><h2>${label}</h2>${body?'<p>'+note+'</p>'+body:'<p>Записей за месяц нет.</p>'}</article>`
 }).join('')
}
function teamSalary(data){
 if(data.month==='2027-01'&&data.role==='ADMIN')return januaryForecast(data,data.cards,true)
 const {cards,extra,month}=data
 const pay=cards.map(c=>extra?.[c.code]?.pay||[])
 const cut=cards.flatMap((c,i)=>[c.official?.day,...pay[i].map(p=>p.cut)]).filter(d=>d?.startsWith(month+'-')).sort().at(-1)
 const matches=pay.map(list=>{
  const rows=list.filter(p=>p.cut===cut)
  return cut&&rows.length===1&&['gross','deductions','net'].every(k=>Number.isFinite(rows[0][k]))?rows[0]:null
 })
 const rows=matches.filter(Boolean),n=rows.filter(p=>p.incomplete).length
 const sum=k=>fmt(rows.reduce((a,p)=>a+p[k],0))
 let html='<article class="overview"><h2>Предварительный расчёт</h2>'
 if(rows.length){
  html+='<p>Официальный срез по '+stamp(cut)+' · в сумах</p>'+row('Рассчитано',rows.length+' из '+cards.length)
  if(rows.length!==cards.length)html+='<p class="gold">Показаны суммы только по доступным расчётам за эту дату.</p>'
  if(n)html+='<p class="gold">Не все пороги заполнены. Расчётов с неполными данными · '+n+'.</p>'
  const breakdown=rows.every(p=>Number.isFinite(p.bonus)&&Number.isFinite(p.yapFine))
  html+=row('До удержаний',sum('gross'))+(breakdown?row('В том числе бонусы',sum('bonus')):'')+row('Удержания',sum('deductions'))+
   (breakdown?row('За пороги',fmt(rows.reduce((n,p)=>n+p.deductions-p.yapFine,0)))+row('За YAP',sum('yapFine')):'')+'<hr>'+row('<b>После удержаний</b>',sum('net'),'mint')
 }else html+='<p>Расчёта '+(cut?'по '+stamp(cut):'за этот месяц')+' пока нет.</p>'
 return html+'</article>'+forecastPay(data,cards)+'<h2 class="people">По сотрудникам</h2>'+cards.map((c,i)=>{
  const p=matches[i]
  return `<button class="item" data-person="${i}"><span class="person">${esc(c.name)}<small>${p?p.incomplete?'Проверьте пороги':'После удержаний':'Нет расчёта на эту дату'}</small></span><span class="score">${p?fmt(p.net):'—'} ›</span></button>`
 }).join('')
}
function calendarView(calendar,m,today,date){
 const lastDay=+last(m).slice(-2),end=m===today.slice(0,7)?+today.slice(-2):lastDay
 const fields=['total','recorded','opened','late','finished','noFinish','staticGeo','shortVideo']
 if(!Array.isArray(calendar)||calendar.length!==end||calendar.some((s,i)=>!s||s.date!==dateOf(m,0,i+1)||
  fields.some(k=>!Number.isSafeInteger(s[k])||s[k]<0)||s.recorded>s.total||s.opened>s.recorded||
  s.late>s.opened||s.finished+s.noFinish>s.recorded||s.noFinish>s.opened||s.finished<s.opened-s.noFinish||
  s.staticGeo>s.recorded||s.shortVideo>s.recorded)){
  return '<p id="calendar" class="gold">Не удалось сверить календарь. Ниже данные за выбранный день.</p>'
 }
 const sum=k=>calendar.reduce((n,s)=>n+s[k],0)
 const recorded=sum('recorded'),opened=sum('opened'),finished=sum('finished')
 const closed=opened-sum('noFinish'),partial=recorded-opened
 const offset=(new Date(m+'-01T00:00:00Z').getUTCDay()+6)%7
 const days=Array.from({length:lastDay},(_,i)=>{
  const s=calendar[i],day=i+1
  if(!s)return `<span class="future">${day}</span>`
  const attention=s.late||s.recorded>s.opened||s.staticGeo||s.shortVideo||(s.date<today&&s.noFinish)
  const label=s.recorded?'Открыли '+s.opened+' из '+s.total+(attention?'. Есть отметки для проверки':''):'Нет записей'
  return `<button data-date="${s.date}" aria-label="${stamp(s.date)}. ${label}" aria-pressed="${s.date===date}" class="${attention?'review':s.recorded?'has':'empty'}">${day}<small>${s.recorded?s.opened:'—'}${attention?'!':''}</small></button>`
 }).join('')
 return `<article class="cal" id="calendar"><h2>Смены за месяц</h2>
 ${recorded?`<div class="calstats"><div>Открыли<b>${opened}</b></div><div>С финишем<b>${closed}</b></div><div>Опоздали<b>${sum('late')}</b></div></div>
 <p>Дней с записями · ${calendar.filter(s=>s.recorded).length}. Открытых смен без отметки финиша · ${sum('noFinish')}.</p>`:'<p>За этот месяц пока нет записей о сменах.</p>'}
 <div class="monthgrid">${['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(v=>'<small>'+v+'</small>').join('')}${'<span></span>'.repeat(offset)}${days}</div>
 <p>Под датой — число открытых смен. Прочерк означает, что записей нет. <b class="gold">!</b> — есть отметки для проверки.</p>
 ${recorded?`<details><summary>Проверка отметок за месяц</summary>
 ${row('Всего записей',recorded)}${row('Неполное открытие',partial)}
 ${row('Все отметки финиша',finished)}${row('Финиш без полного открытия',finished-closed)}
 ${row('Статичная геолокация',sum('staticGeo'))}${row('Видео короче 4 секунд',sum('shortVideo'))}
 <p>В число смен с финишем входят только смены с геолокацией и видео на старте. Одна смена может попасть в несколько категорий.</p></details>`:''}</article>`
}
function shifts({staff,date,summary:s},m,today,team,calendar){
 const max=m===today.slice(0,7)?today:last(m),recorded=s.recorded??staff.filter(r=>r.recorded).length
 const step=(offset,label)=>`<button data-day="${offset}" ${(offset<0?date<=m+'-01':date>=max)?'disabled':''}>${label}</button>`
 const list=team?[...staff].sort((a,b)=>Number(b.recorded)-Number(a.recorded)):staff
 return (team?calendarView(calendar,m,today,date):'')+`<article id="shift-day">
 ${team?'<button class="all" data-calendar="1">↑ К календарю</button>':''}<label class="row">День смены <input type="date" id="line" min="${m}-01" max="${max}" value="${esc(date)}"></label>
 ${team?'<div class="day-nav">'+step(-1,'‹ На день назад')+step(1,'На день вперёд ›')+'</div>':''}
 ${row('Открыли смену',fmt(s.opened)+' из '+fmt(s.total))}${team?row('Неполные данные',fmt(recorded-s.opened),recorded>s.opened?'gold':'')+row('Нет записи',fmt(s.total-recorded)):''}${row('Опоздали',fmt(s.late))}${row(team?'Есть отметка финиша':'Завершили',fmt(s.finished))}
 ${team?'<p>Для открытия нужны геолокация и видео. Отсутствие записи не подтверждает невыход.</p>':''}</article>`+
 list.map(r=>`<article><h2>${esc(r.name)}</h2>${r.recorded?
 row('Статус',r.finished&&r.opened?'Смена завершена':r.opened?(team&&date<today?'Нет отметки финиша':'Смена открыта'):'Неполные данные',r.opened&&(!team||r.finished||date===today)?'mint':'gold')+
 (team&&!r.opened?'<p class="gold">'+(r.videoStart?'Есть видео, нет геолокации':r.geoStart?'Есть геолокация, нет видео':'Нет геолокации и видео')+'</p>':'')+
 row('Геолокация',esc(r.geoStart))+row('Видео',esc(r.videoStart))+
 (r.staticGeo?'<p class="gold">Статичная геолокация</p>':'')+
 (r.shortVideo?'<p class="gold">Видео короче 4 секунд</p>':'')+
 (r.late?row('Опоздание',fmt(r.lateMinutes)+' мин','gold'):'')+
 row('Перерывы',fmt(r.breaks))+row('Финиш',esc(r.finish))+row('Финишное видео',r.finishVideo?'Есть':'—'):
 '<p>Нет записи за этот день.</p>'}</article>`).join('')
}
export function render(data,tab='kpi',idx=-1,metric='ecc'){
 const {role,month:m,today,cards}=data,solo=role==='HOSTESS',privateView=solo||role==='ADMIN'
 const c=cards[solo?0:idx],x=privateView&&c?data.extra?.[c.code]:null
 const tabs={kpi:solo?'Мои KPI':'Команда',...(privateView?{history:'История',salary:'Зарплата'}:{}),line:'Смены'}
 if(!Object.hasOwn(tabs,tab))tab='kpi'
 const prev=m>(data.manage?'2026-12':'2000-01'),next=m<today.slice(0,7)
 let html=`<div class="rail"><button data-step="-1" aria-label="Прошлый месяц" ${prev?'':'disabled'}>‹</button><strong>${title(m)}</strong><button data-step="1" aria-label="Следующий месяц" ${next?'':'disabled'}>›</button></div>
 <nav>${Object.entries(tabs).map(([id,label])=>`<button data-tab="${id}" aria-pressed="${tab===id}">${label}</button>`).join('')}</nav>
 <p>${{ADMIN:'Координатор',HOSTESS:'Сотрудник',OBSERVER:'Наблюдатель'}[role]}</p>`
 if(tab==='line')return html+shifts(data.line,m,today,role==='ADMIN',data.calendar)
 if(!cards.length)return html+'<article>За этот месяц нет карточек.</article>'
 if(role==='ADMIN'&&!c&&tab==='kpi'){
  if(m!==today.slice(0,7))html+='<button class="all" data-current="1">Текущий месяц · '+title(today.slice(0,7))+'</button>'
  if(cards.some(v=>!v.plan)||m===today.slice(0,7))html+=monthStatus(data)
 }else if(!(role==='ADMIN'&&m==='2027-01'&&tab==='salary')&&cards.every(v=>!v.plan))html+=`<article><p>За этот месяц нет планов.</p>${prev?'<button class="primary" data-step="-1">'+title(shiftMonth(m,-1))+'</button>':''}</article>`
 if(!solo&&!c&&tab==='kpi')return html+overview(cards,data,metric)
 if(!solo){
  if(c)html+='<button class="all" data-person="-1">Вся команда</button>'
  html+=`<select aria-label="Сотрудник" id="person"><option value="-1">Вся команда</option>${cards.map((v,i)=>`<option value="${i}" ${i===idx?'selected':''}>${esc(v.name)}</option>`).join('')}</select>`
  if(!c&&role==='ADMIN')return html+(tab==='history'?teamHistory(data):teamSalary(data))
  if(!c)return html+'<p>Выберите сотрудника.</p>'
 }
 html+=`<h1>${esc(c.name)}</h1><p>${esc(c.team)}${x?.grade?' · '+esc(x.grade):''}</p>`
 if(!c.plan&&cards.some(v=>v.plan))html+='<p>План не задан.</p>'
 if(tab==='kpi')return html+results(c,m,privateView,data)
 return html+(x?(tab==='history'?history(x):salary(x,data,c)):'<p>Нет данных.</p>')
}

const forms={plans:'Планы на месяц',official:'Официальный срез',thresholds:'Пороги и YAP',roster:'Состав команды',add:'Новый сотрудник',archive:'В архив',restore:'Восстановить'}
const cols=kind=>kind==='thresholds'?['GT %','TG %','Звонки %','YAP']:['ECC','Meet','EA','Часы']
function previousFor(data,c,kind,date){
 const x=data.extra[c.code]
 const obj=kind==='plans'?c.plan:kind==='official'?x.cuts.find(r=>r.day===date):x.thresholds
 return (kind==='thresholds'?['gt','tg','calls','yap']:keys).map(k=>obj?.[k]??'')
}
export function parseCells(values,kind,date){
 if(values.length!==4)throw Error('В строке нужны четыре значения.')
 return values.map((v,i)=>{
  const s=String(v).trim().replace(',','.')
  const n=Number(s)
  const max=kind==='thresholds'&&i<3?100:kind!=='thresholds'&&i===3?Number(date.slice(8))*24:999999
  if(!/^\d{1,6}(?:\.\d{1,6})?$/.test(s)||n>max||kind==='plans'&&!n||
   ((kind==='thresholds'?i===3:i<3)&&!Number.isInteger(n)))throw Error('Проверьте поле «'+cols(kind)[i]+'».')
  return n
 })
}
export function pasteRows(text,team,kind,date){
 const parsed=new Map()
 for(const line of text.trim().split(/\r?\n/)){
  if(!line.trim())continue
  const a=line.trim().split(/[\s;]+/),raw=a.slice(0,-4).join(' ').toLowerCase()
  const matches=team.filter(c=>[c.code,c.name].some(v=>v.trim().replace(/\s+/g,' ').toLowerCase()===raw))
  if(matches.length!==1)throw Error('Проверьте код или полное имя сотрудника и четыре значения в каждой строке.')
  const c=matches[0]
  if(parsed.has(c.code))throw Error('Сотрудник повторяется в списке.')
  parsed.set(c.code,parseCells(a.slice(-4),kind,date))
 }
 if(!parsed.size)throw Error('Вставьте строки с показателями.')
 return parsed
}
function manageButton(data){
 const m=data.manage
 if(data.role!=='ADMIN'||!m)return ''
 return `<div class="managebar"><span><small>Google · ${esc(m.checked||'нет проверки')}</small>${m.sync?.conflicts?'<br><small class="gold">Расхождений · '+fmt(m.sync.conflicts)+'</small>':''}</span><button data-mode="menu">Управление</button></div>`
}
function editor(data,kind,date){
 const {manage:m,month,cards}=data
 const back=kind==='menu'?'home':'menu'
 const top=`<div class="row"><button data-mode="${back}">Назад</button><b>${title(month)}</b></div><h1>${forms[kind]||'Управление'}</h1>`
 if(kind==='menu')return top+(month!==data.today.slice(0,7)?'<button class="primary" data-now>Планы · '+title(data.today.slice(0,7))+'</button>':'')+`<p>Изменения сохраняются в SFP 2.0. Исходная таблица Google остаётся без изменений.</p>`+
 ['plans','official','thresholds','roster'].map((key,i)=>`<button class="item" data-mode="${key}"><span class="person">${key==='plans'&&!cards.some(c=>c.plan)?'Создать месяц':forms[key]}<small>${['ECC, Meet, EA и часы','Фактические итоги по выбранную дату','GT, TG, звонки и YAP','Добавление, архив и восстановление'][i]}</small></span></button>`).join('')+
 `<article><h2>Обмен с Google</h2><p>Последняя проверка · ${esc(m.checked||'нет данных')}</p><p>Проверено строк · ${fmt(m.sync?.checked)}<br>Изменено · ${fmt(m.sync?.changed)}<br>Расхождений · ${fmt(m.sync?.conflicts)}</p>${m.edited?'<p>Ручные изменения · '+esc(m.edited)+'</p>':''}</article>`
 if(kind==='roster')return top+`<button class="primary" data-mode="add">Добавить сотрудника</button><p>Архив действует с текущего месяца. История, планы и привязки сохраняются.</p>`+
 m.team.map(p=>`<article><b>${esc(p.name)}</b><p>${esc(p.code)} · ${esc(p.team)} · ${esc(p.grade)}${p.pending?' · Без привязки Telegram':''}${p.archived?' · В архиве':''}</p><button data-state="${esc(p.code)}">${p.archived?'Восстановить':'В архив'}</button></article>`).join('')
 if(kind==='add')return top+`<article><label>Фамилия и имя<input id="nm" type="text" maxlength="80" autocomplete="off"></label><label>Команда<select id="team"><option>IQOS</option><option>B&amp;B</option></select></label><label>Грейд<select id="grade"><option>Базовый</option><option>Уверенный</option><option>Мастер</option></select></label><p>Карточка появится с ${stamp(data.today)}. Доступ в Telegram и приглашение не выдаются.</p></article>`+checkBar
 if(!cards.length)return top+'<p>За этот месяц нет сотрудников.</p>'
 const target=kind==='official'?date:last(month)
 let body=top
 if(kind==='official')body+=`<label class="row">Дата среза<input type="date" id="cut" min="${month}-01" max="${month===data.today.slice(0,7)?data.today:last(month)}" value="${esc(date)}"></label><p>Итоги с начала месяца включительно. Проверьте дату перед вводом.</p>`
 if(kind==='plans'&&m.team.some(p=>p.prior))body+='<button class="all" data-copy>Заполнить пустые планы из прошлого месяца</button>'
 if(kind==='thresholds')body+='<p>Сначала задайте планы. Проценты вводите без знака %.</p>'
 body+=`<details><summary>Вставить сразу несколько строк</summary><p>Код или полное имя, затем ${cols(kind).join(' · ')}. По одному сотруднику в строке.</p><textarea id="bulk" rows="4" placeholder="${esc(cards[0].code)} ${kind==='thresholds'?'85 40 60 1':'300 60 10 120'}"></textarea><button data-fill>Перенести в поля</button><p id="pasteInfo" role="status"></p></details>`
 body+=cards.map((c,i)=>{
  const v=previousFor(data,c,kind,target)
  return `<article data-i="${i}"><strong>${esc(c.name)}</strong> · ${esc(c.code)}<div class="fields">${cols(kind).map((label,j)=>`<label>${label}<input inputmode="decimal" type="text" value="${esc(v[j])}" maxlength="13"></label>`).join('')}</div></article>`
 }).join('')
 return body+checkBar
}
const checkBar='<div class="confirmbar"><p role="alert" class="gold" id="problem"></p><button class="primary" data-preview>Проверить изменения</button></div>'

if(typeof document!=='undefined'){
 const tg=window.Telegram?.WebApp,main=document.querySelector('main')
 tg?.ready()
 tg?.expand()
 const localMonth=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Samarkand',year:'numeric',month:'2-digit'}).format(new Date())
 let expireTimer
 let data,tab='kpi',idx=-1,metric='ecc',request,month=localMonth(),day
 const initial=new URLSearchParams(window.location?.search||'').get('month')
 if(initial==='2026-12'&&initial<=month)month=initial
 let mode='',cut='',pending=null,saving=false,notice=''
 const pick=selector=>main.querySelector(selector)
 const allRows=()=>Array.from(main.querySelectorAll('article[data-i]'))
 const cells=row=>Array.from(row.querySelectorAll('input'))
 function openEditor(next){
  mode=next==='home'?'':next
  pending=null
  cut=month===data.today.slice(0,7)?data.today:last(month)
  draw()
 }
 function showPreview(change,summary){
  pending={...change,rev:data.manage.rev,month}
  pick('#panel').hidden=true
  pick('#confirm').innerHTML=`<h1>Проверка</h1><article><h2>${forms[change.kind]}</h2>${summary}</article><p class="gold" id="trouble" role="alert"></p><button data-apply class="primary">Подтвердить и сохранить</button><button class="all" data-cancel>Вернуться без сохранения</button>`
  window.scrollTo(0,0)
 }
 function prepare(){
  if(mode==='add'){
   const name=pick('#nm').value.trim(),team=pick('#team').value,grade=pick('#grade').value
   if(name.length<2||/[<>]/.test(name))throw Error('Введите фамилию и имя.')
   return showPreview({kind:mode,name,team,grade},`<p>${esc(name)} · ${esc(team)} · ${esc(grade)}</p><p>С ${stamp(data.today)}, без доступа к боту.</p>`)
  }
  if(pick('#bulk')?.value.trim())throw Error('Сначала нажмите «Перенести в поля».')
  const rows=[],messages=[]
  for(const el of allRows()){
   const c=data.cards[+el.dataset.i],raw=cells(el).map(e=>e.value.trim()),prev=previousFor(data,c,mode,cut)
   if(raw.every((s,i)=>s===String(prev[i])))continue
   try{
    const values=parseCells(raw,mode,mode==='official'?cut:last(month))
    if(mode==='thresholds'&&!c.plan)throw Error('Сначала укажите план.')
    rows.push({code:c.code,values})
    messages.push(`<hr><b>${esc(c.name)}</b><p>Было · ${prev.map(fmt).join(' / ')}</p><p class="mint">Станет · ${values.map(fmt).join(' / ')}</p>`)
   }catch(e){throw Error(c.name+' · '+e.message)}
  }
  if(!rows.length)throw Error('Нет изменений для сохранения.')
  showPreview({kind:mode,rows,...(mode==='official'?{date:cut}:{})},`<p>${mode==='official'?stamp(cut):title(month)} · Строк для записи · ${rows.length}</p><p>${cols(mode).join(' / ')}</p>`+messages.join(''))
 }
 async function save(){
  if(!pending||saving)return
  saving=true
  const body=JSON.stringify(pending),btn=pick('[data-apply]'),cancel=pick('[data-cancel]'),error=pick('#trouble')
  btn.disabled=cancel.disabled=true;btn.textContent='Сохранение…'
  const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),16000)
  try{
   const r=await fetch(endpoint,{method:'POST',credentials:'omit',redirect:'error',cache:'no-store',signal:ctrl.signal,headers:{'content-type':'application/json','x-sfp-init':tg.initData},body})
   const a=await r.json()
   if(!data)return
   if(!r.ok||!a.ok){
    error.textContent=({401:'Сеанс истёк. Откройте кабинет через Telegram заново.',403:'Нет доступа.',409:'Данные изменились. Нажмите кнопку обновления и повторите ввод.',422:a.error==='duplicate'?'Сотрудник с таким именем уже есть.':'Проверьте значения, месяц и дату среза.'})[r.status]||'Проверьте результат через обновление.'
    return
   }
   notice='Сохранено · '+forms[pending.kind]
   if(['add','archive','restore'].includes(pending.kind)){month=data.today.slice(0,7);day=undefined}
   mode='';pending=null;tab='kpi';idx=-1
   await refresh()
  }catch{error.textContent='Не удалось подтвердить запись. Обновите кабинет перед повтором.'}
  finally{clearTimeout(timer);saving=false;cancel.disabled=false;btn.textContent='Подтвердить и сохранить'}
 }
 function manageClick(b){
  if(b.hasAttribute('data-now')){month=data.today.slice(0,7);day=undefined;mode='plans';cut=data.today;pending=null;refresh();return}
  if(b.dataset.mode!==undefined)return openEditor(b.dataset.mode)
  if(b.dataset.state){
   const p=data.manage.team.find(x=>x.code===b.dataset.state)
   return showPreview({kind:p.archived?'restore':'archive',code:p.code},`<p>${esc(p.name)} · ${esc(p.code)}</p><p>История и права Telegram сохранятся.</p>`)
  }
  if(b.hasAttribute('data-cancel')){pending=null;pick('#confirm').innerHTML='';pick('#panel').hidden=false;return}
  if(b.hasAttribute('data-apply'))return save()
  try{
   if(b.hasAttribute('data-preview'))return prepare()
   const paste=b.hasAttribute('data-fill')
   const parsed=paste?pasteRows(pick('#bulk').value,data.cards,mode,mode==='official'?cut:last(month)):null
   let count=0
   for(const el of allRows()){
    const c=data.cards[+el.dataset.i],inputs=cells(el)
    const vals=paste?parsed.get(c.code):inputs.every(x=>!x.value.trim())&&data.manage.team.find(p=>p.code===c.code)?.prior
    if(vals){inputs.forEach((x,j)=>x.value=vals[j]);count++}
   }
   if(paste)pick('#bulk').value=''
   const msg='Заполнено строк · '+count+'. Проверьте значения перед сохранением.'
   if(paste)pick('#pasteInfo').textContent=msg
   else b.textContent=msg
  }catch(e){pick(b.hasAttribute('data-fill')?'#pasteInfo':'#problem').textContent=e.message}
 }

 function draw(keepPosition=false){
  main.innerHTML=mode?'<section id="panel">'+editor(data,mode,cut)+'</section><section id="confirm"></section>':
    (notice?'<p class="mint" role="status">'+esc(notice)+'</p>':'')+manageButton(data)+render(data,tab,idx,metric)
  notice=''
  if(!keepPosition)window.scrollTo(0,0)
 }
 async function refresh(focusDay=false){
  request?.abort()
  const op=request=new AbortController()
  const timer=setTimeout(()=>op.abort(),14000)
  const previous=data?.cards[idx]?.code
  data=null
  main.innerHTML='<article>Загрузка отчёта…</article>'
  try{
   if(!tg?.initData){main.innerHTML='<article>Откройте кабинет из меню бота в Telegram.</article>';return}
   const response=await fetch(endpoint,{method:'POST',cache:'no-store',credentials:'omit',redirect:'error',signal:op.signal,
    headers:{'content-type':'application/json','x-sfp-init':tg.initData},body:JSON.stringify({month,date:day})})
   if(request!==op)return
   if(!response.ok){
    const message=({401:'Вход недоступен или сеанс истёк. Откройте кабинет заново через Telegram.',403:'Нет доступа к выбранному отчёту.'})[response.status]||'Сервис временно недоступен.'
    main.innerHTML='<article>'+message+'</article>';return
   }
   const report=await response.json()
   if(request!==op)return
   if(!report.ok||report.month!==month||!['HOSTESS','OBSERVER','ADMIN'].includes(report.role)||report.role!==report.line?.role||!Array.isArray(report.cards))throw Error()
   if(!report.extra&&report.role==='ADMIN')throw Error()
   if(report.role!=='ADMIN'||!report.manage)mode=''
   data=report
   clearTimeout(expireTimer)
   const signedAt=Number(new URLSearchParams(tg.initData).get('auth_date'))*1000
   const lifetime=signedAt?Math.min(600000,Math.max(0,signedAt+600000-Date.now())):600000
   expireTimer=setTimeout(()=>{
    data=null;pending=null;mode=""
    main.innerHTML='<article>Время просмотра истекло. Откройте кабинет заново через Telegram.</article>'
   },lifetime)
   idx=previous?data.cards.findIndex(c=>c.code===previous):-1
   draw()
   if(focusDay&&tab==='line')main.querySelector?.('#shift-day')?.scrollIntoView?.({block:'start'})
  }catch{
   if(request===op){data=null;main.innerHTML='<article>Не удалось загрузить данные. Нажмите ↻, чтобы повторить.</article>'}
  }finally{clearTimeout(timer)}
 }
 document.querySelector('#refresh').onclick=()=>{if(!saving){mode='';pending=null;refresh()}}
 main.onclick=e=>{
  const b=e.target.closest('button')
  if(!b||!data||b.disabled||saving)return
  if(data.manage&&data.role==='ADMIN'&&(mode||b.dataset.mode!==undefined))return manageClick(b)
  if(b.dataset.current&&data.role==='ADMIN'){month=data.today.slice(0,7);day=undefined;idx=-1;refresh();return}
  if(keys.includes(b.dataset.rank)&&data.role==='ADMIN'){
   metric=b.dataset.rank;draw(true);return
  }
  if(b.dataset.step){
   month=shiftMonth(month,Number(b.dataset.step));day=undefined
   refresh();return
  }
  if(tab==='line'&&data.role==='ADMIN'){
   if(b.dataset.calendar){pick('#calendar')?.scrollIntoView?.({block:'start'});return}
   if(b.dataset.date){
    const selected=b.dataset.date
    if(selected.slice(0,7)!==month||selected>data.today||!data.calendar?.some(d=>d.date===selected))return
    if(selected===data.line.date)pick('#shift-day')?.scrollIntoView?.({block:'start'})
    else {day=selected;refresh(true)}
    return
   }
  }
  if(b.dataset.day&&tab==='line'&&data.role==='ADMIN'){
   const next=dateOf(month,0,Number(data.line.date.slice(-2))+Number(b.dataset.day))
   if(next.slice(0,7)===month&&next<=data.today){day=next;refresh(true)}
   return
  }
  if(b.dataset.person!==undefined)idx=Number(b.dataset.person)
  if(b.dataset.tab){
   tab=b.dataset.tab
   if(tab==='kpi'&&b.getAttribute?.('aria-pressed')==='true')idx=-1
  }
  draw()
 }
 main.onchange=e=>{
  if(!data)return
  if(e.target.id==='cut'){
   if(!e.target.validity.valid||!e.target.value){e.target.value=cut;return}
   if((allRows().some(el=>cells(el).some(x=>x.value!==x.defaultValue))||pick('#bulk').value.trim())&&!window.confirm('Сменить дату и очистить несохранённый ввод?')){e.target.value=cut;return}
   cut=e.target.value;draw();return
  }
  if(e.target.id==='person'){
   idx=Number(e.target.value)
   draw()
  }
  if(e.target.id==='line'&&e.target.validity.valid&&e.target.value){day=e.target.value;refresh(true)}
 }
 window.addEventListener('pagehide',()=>{clearTimeout(expireTimer);request?.abort();request=null;data=null;pending=null;mode="";main.textContent=''})
 window.addEventListener('pageshow',e=>{if(e.persisted)refresh()})
 refresh()
}

