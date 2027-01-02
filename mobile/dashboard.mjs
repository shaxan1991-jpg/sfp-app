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
function overview(cards){
 const grid=keys.map(k=>{
  const fact=total(cards,'current',k),plan=total(cards,'plan',k),official=total(cards,'official',k)
  const width=plan>0&&fact!=null?Math.min(100,fact/plan*100):null
  return `<section><div class="row"><strong>${metrics[k]}</strong><span class="${width===100?'mint':'blue'}">${pct(fact,plan).replace(' · ','')}</span></div>
  <b>${fmt(fact)} <small>/ ${fmt(plan)}</small></b>
  ${width!=null?`<div class="bar ${width===100?'mint':'blue'}"><div style="width:${width}%"></div></div>`:''}
  <small>Официально · ${fmt(official)}</small></section>`
 }).join('')
 const dates=[...new Set(cards.map(c=>c.official?.day))]
 const summary=dates.length===1&&dates[0]?'Срез по '+stamp(dates[0]):dates.length>1?'Даты срезов различаются':'Нет официального среза'
 const empty=cards.every(c=>!c.current&&!c.plan&&!c.official)
 return (empty?'':`<article class="overview"><h2>Выполнение плана</h2><small>${summary}</small><div class="grid">${grid}</div>
 <p>${cards.some(c=>!c.current||!c.plan)?'Прочерк означает, что данных по команде недостаточно.':'В итог включены полные отчёты после среза. Без среза учтены все полные отчёты.'}</p></article>`)+
 `<h2 class="people">Команда · ${cards.length}</h2>`+
 cards.map((c,i)=>{
  const initials=String(c.name??'').trim().split(/\s+/).slice(0,2).map(w=>w[0]||'').join('')
  return `<button class="item" data-person="${i}"><span class="avatar">${esc(initials)}</span><span class="person"><strong>${esc(c.name)}</strong><small>${esc(c.team)} · ${c.official?'Срез '+short(c.official.day):'Нет среза'}</small></span>
  ${c.current?`<span class="score">ECC ${fmt(c.current.ecc)}<small>Meet ${fmt(c.current.meet)}</small></span>`:''}</button>`
 }).join('')
}
function bar(label,value,plan,cls){
 const w=Math.min(100,Math.max(0,value/plan*100))
 return row(label,fmt(value)+pct(value,plan),cls)+(plan>0&&Number.isFinite(value)?`<div class="bar ${cls}"><div style="width:${w}%"></div></div>`:'')
}
function results(c,m,privateView){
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
   (value!=null&&plan>0?(value===plan?row('План выполнен','✓','mint'):row(value>plan?'Сверх плана':'До плана',fmt(Math.abs(plan-value)),value>plan?'mint':'gold')):'')
 }).join('')+'</article>'
}
function history(x){
 return [['Официальные срезы',x.cuts],['Дневные отчёты',x.daily]].map(([label,rows])=>
  `<article><h2>${label}</h2>${rows.length?'<table><thead><tr><th>Дата</th><th>ECC</th><th>Meet</th><th>EA</th><th>Часы</th></tr></thead><tbody>'+
  rows.map(r=>'<tr><td>'+short(r.day)+'</td>'+keys.map(k=>'<td>'+fmt(r[k])+'</td>').join('')+'</tr>').join('')+'</tbody></table>':'<p>Записей нет.</p>'}</article>`).join('')
}
function salary(x){
 const t=x.thresholds
 return `<article><h2>Пороги и YAP</h2>${t?['gt','tg','calls','yap'].map((k,i)=>row(['GT','TG','Звонки','YAP'][i],fmt(t[k])+(i<3&&t[k]!=null?'%':''))).join(''):'<p>Нет данных за месяц.</p>'}</article>
 <article><h2>Предварительный расчёт</h2><p>Только по официальным срезам. Расчёт в сумах с начала месяца. Срезы не складываются.</p>${x.pay.length?x.pay.map((p,i)=>
 `<details ${i?'':'open'}><summary>По ${stamp(p.cut)}</summary>${p.incomplete?'<p class="gold">Не все пороги заполнены. Сумма может измениться.</p>':''}
 ${row('До удержаний',fmt(p.gross))}${row('В том числе бонус',fmt(p.bonus))}${row('Удержания',fmt(p.deductions))}${row('Из них за YAP',fmt(p.yapFine))}${row('<b>После удержаний</b>',fmt(p.net),'mint')}</details>`).join(''):'<p>Расчёта за этот месяц пока нет.</p>'}</article>`
}
function shifts({staff,date,summary:s},m,today){
 return `<article><label class="row">День смены <input type="date" id="line" min="${m}-01" max="${m===today.slice(0,7)?today:last(m)}" value="${esc(date)}"></label>
 ${row('Открыли смену',fmt(s.opened)+' из '+fmt(s.total))}${row('Опоздали',fmt(s.late))}${row('Завершили',fmt(s.finished))}</article>`+
 staff.map(r=>`<article><h2>${esc(r.name)}</h2>${r.recorded?
 row('Статус',r.finished&&r.opened?'Смена завершена':r.opened?'Смена открыта':'Неполные данные',r.opened?'mint':'gold')+
 row('Геолокация',esc(r.geoStart))+row('Видео',esc(r.videoStart))+
 (r.staticGeo?'<p class="gold">Статичная геолокация</p>':'')+
 (r.shortVideo?'<p class="gold">Видео короче 4 секунд</p>':'')+
 (r.late?row('Опоздание',fmt(r.lateMinutes)+' мин','gold'):'')+
 row('Перерывы',fmt(r.breaks))+row('Финиш',esc(r.finish))+row('Финишное видео',r.finishVideo?'Есть':'—'):
 '<p>Нет записи за этот день.</p>'}</article>`).join('')
}
export function render(data,tab='kpi',idx=-1){
 const {role,month:m,today,cards}=data,solo=role==='HOSTESS',privateView=solo||role==='ADMIN'
 const c=cards[solo?0:idx],x=privateView&&c?data.extra?.[c.code]:null
 const tabs={kpi:solo?'Мои KPI':'Команда',...(privateView?{history:'История',salary:'Зарплата'}:{}),line:'Смены'}
 if(!(tab in tabs))tab='kpi'
 const prev=m>'2000-01',next=m<today.slice(0,7)
 let html=`<div class="rail"><button data-step="-1" aria-label="Прошлый месяц" ${prev?'':'disabled'}>‹</button><strong>${title(m)}</strong><button data-step="1" aria-label="Следующий месяц" ${next?'':'disabled'}>›</button></div>
 <nav>${Object.entries(tabs).map(([id,label])=>`<button data-tab="${id}" aria-pressed="${tab===id}">${label}</button>`).join('')}</nav>
 <p>${{ADMIN:'Координатор',HOSTESS:'Сотрудник',OBSERVER:'Наблюдатель'}[role]}</p>`
 if(tab==='line')return html+shifts(data.line,m,today)
 if(!cards.length)return html+'<article>За этот месяц нет карточек.</article>'
 if(cards.every(v=>!v.plan))html+=`<article><p>За этот месяц нет планов.</p>${prev?'<button class="primary" data-step="-1">'+title(shiftMonth(m,-1))+'</button>':''}</article>`
 if(!solo&&!c&&tab==='kpi')return html+overview(cards)
 if(!solo){
  if(c)html+='<button class="all" data-person="-1">Вся команда</button>'
  html+=`<select aria-label="Сотрудник" id="person"><option value="-1">Вся команда</option>${cards.map((v,i)=>`<option value="${i}" ${i===idx?'selected':''}>${esc(v.name)}</option>`).join('')}</select>`
  if(!c)return html+'<p>Выберите сотрудника.</p>'
 }
 html+=`<h1>${esc(c.name)}</h1><p>${esc(c.team)}${x?.grade?' · '+esc(x.grade):''}</p>`
 if(!c.plan&&cards.some(v=>v.plan))html+='<p>План не задан.</p>'
 if(tab==='kpi')return html+results(c,m,privateView)
 return html+(x?(tab==='history'?history(x):salary(x)):'<p>Нет данных.</p>')
}

if(typeof document!=='undefined'){
 const tg=window.Telegram?.WebApp,main=document.querySelector('main')
 tg?.ready()
 tg?.expand()
 const localMonth=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Samarkand',year:'numeric',month:'2-digit'}).format(new Date())
 let expireTimer
 let data,tab='kpi',idx=-1,request,month=localMonth(),day
 const initial=new URLSearchParams(window.location?.search||'').get('month')
 if(initial==='2026-12'&&initial<=month)month=initial
 function draw(){
  main.innerHTML=render(data,tab,idx)
  window.scrollTo(0,0)
 }
 async function refresh(){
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
   data=report
   clearTimeout(expireTimer)
   const signedAt=Number(new URLSearchParams(tg.initData).get('auth_date'))*1000
   const lifetime=signedAt?Math.min(600000,Math.max(0,signedAt+600000-Date.now())):600000
   expireTimer=setTimeout(()=>{
    data=null
    main.innerHTML='<article>Время просмотра истекло. Откройте кабинет заново через Telegram.</article>'
   },lifetime)
   idx=previous?data.cards.findIndex(c=>c.code===previous):-1
   draw()
  }catch{
   if(request===op){data=null;main.innerHTML='<article>Не удалось загрузить данные. Нажмите ↻, чтобы повторить.</article>'}
  }finally{clearTimeout(timer)}
 }
 document.querySelector('#refresh').onclick=refresh
 main.onclick=e=>{
  const b=e.target.closest('button')
  if(!b||!data||b.disabled)return
  if(b.dataset.step){
   month=shiftMonth(month,Number(b.dataset.step));day=undefined
   refresh();return
  }
  if(b.dataset.person!==undefined){idx=Number(b.dataset.person);tab='kpi'}
  if(b.dataset.tab){
   tab=b.dataset.tab
   if(tab==='kpi'&&b.getAttribute?.('aria-pressed')==='true')idx=-1
  }
  draw()
 }
 main.onchange=e=>{
  if(!data)return
  if(e.target.id==='person'){
   idx=Number(e.target.value)
   if(idx===-1)tab='kpi'
   draw()
  }
  if(e.target.id==='line'&&e.target.validity.valid&&e.target.value){day=e.target.value;refresh()}
 }
 window.addEventListener('pagehide',()=>{clearTimeout(expireTimer);request?.abort();request=null;data=null;main.textContent=''})
 window.addEventListener('pageshow',e=>{if(e.persisted)refresh()})
 refresh()
}
