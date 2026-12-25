(function(){
  const base=renderApp,card=renderEmployeeCard;
  let mode='current';
  const keys=['ecc','meet','ea','h'],labels=['ECC','Meet','EA','Часы'];
  const fmt=n=>Number(n).toLocaleString('ru-RU',{maximumFractionDigits:2});
  const ru=s=>s.slice(8)+'.'+s.slice(5,7);
  const banner=document.createElement('div'),body=document.getElementById('content');
  body.before(banner);
  const style=document.createElement('style');
  style.textContent='.sr{background:#111723;border:1px solid #293347;border-radius:16px;padding:13px;margin:10px 0;color:#edf3ff;font:14px/1.45 system-ui}.srnav{display:grid;grid-template-columns:1fr 1fr;gap:5px}.sr button{font:600 14px system-ui;border:0;border-radius:10px;background:#1d2638;color:#c7d6ef;padding:11px 2px}.sr button[aria-pressed=true]{background:#a9ddff;color:#0b253c}.sr p,.srcap{font:13px/1.5 system-ui;color:#abbed7;margin:9px 0}.sr table{width:100%;font-size:13px;font-variant-numeric:tabular-nums;border-collapse:collapse}.sr td,.sr th{padding:8px 2px;text-align:right;border-bottom:1px solid #263247}.sr th{color:#a9bad2;font-weight:500}.sr tr>*:first-child{text-align:left}.sr .warn{color:#ffc479}.sr strong{font-size:16px}.sr .pos{color:#60e6bf}.sr .neg{color:#ff97a9}';
  document.head.append(style);

  function source(x){
    if(mode==='group')return 'Группа и ручной ввод · дней с отчётами '+x.count;
    if(mode==='official')return 'Официальный срез по '+ru(x.cut)+' включительно';
    return x.cut?'Срез по '+ru(x.cut)+' + последующие отчёты группы':'Только группа · нет официального среза';
  }

  renderEmployeeCard=function(x,...args){
    return (x.group?'<div class="srcap">'+source(x)+'</div>':'')+card(x,...args);
  };

  function comparison(x){
    let s='<div class="sr"><strong>'+esc(x.emp.name)+'</strong>';
    if(!x.cut)return s+'<p>Нет официального среза за месяц.</p></div>';
    s+='<p>По '+ru(x.cut)+' включительно · дней с отчётами группы '+x.nBefore+'</p>';
    if(!x.nBefore)s+='<p class="warn">Группа ещё не сдала отчёты за этот период. Сравнивать пока нечего.</p>';
    s+='<table><tr><th>KPI</th><th>Группа</th><th>Офиц.</th><th>Разница</th></tr>';

    keys.forEach((k,i)=>{
      const v=x.delta[k],sign=v>0?'+':'';
      s+='<tr><td>'+labels[i]+'</td><td>'+(x.nBefore?fmt(x.before[k]):'—')+'</td><td>'+fmt(x.official.cum[k])+'</td><td class="'+(v>0?'pos':v<0?'neg':'')+'">'+(x.nBefore?sign+fmt(v):'—')+'</td></tr>';
    });
    return s+'</table></div>';
  }

  renderApp=function(){
    const d=state.data;
    banner.replaceChildren();
    if(!d||d.reportsVersion!==1||state.demo)return base();

    const single=d.role==='HOSTESS',all=d.list.filter(x=>single||state.team==='ALL'||state.team===x.emp.team);
    const risk=!single&&state.tab==='risk';
    if(risk)mode='current';

    const selected=mode==='official'?all.filter(x=>x.cut):all;
    const wrap=document.createElement('div');
    wrap.className='sr';
    banner.append(wrap);

    const nav=document.createElement('div');
    nav.className='srnav';
    wrap.append(nav);

    for(const [id,t] of Object.entries({
      current:'Сводка',
      group:'Группа',
      official:'Официальные',
      diff:'Сверка'
    })){
      const b=document.createElement('button');
      b.textContent=t;
      b.setAttribute('aria-pressed',String(mode===id));
      b.onclick=()=>{
        mode=id;
        if(risk)document.querySelector('[data-tab="kpi"]').click();
        else renderApp();
      };
      nav.append(b);
    }

    const note=(text,warn=false)=>{
      const p=document.createElement('p');
      p.textContent=text;
      if(warn)p.className='warn';
      wrap.append(p);
    };

    note(({
      current:'По каждому сотруднику берём последний срез и добавляем отчёты после него. Без среза берём все отчёты группы.',
      group:'Дневные отчёты из группы и ручной ввод за месяц.',
      official:'Последний срез каждого сотрудника. LE рассчитан на дату его среза. В итог и план входят только сотрудники со срезом.',
      diff:'Разница = официальный факт минус отчёты группы по ту же дату включительно.'
    })[mode]);

    if(mode!=='group')note('Со срезом '+all.filter(x=>x.cut).length+' из '+all.length);

    if(d.tests)note('Тест E1 за 22.12 пропущен. Проверьте Сверка_Офиц перед рассылкой.',true);

    if(single&&selected.length&&mode!=='diff')note(source(selected[0]));

    if(mode==='official'&&selected.length<all.length)
      note('Нет среза · '+all.filter(x=>!x.cut).map(x=>x.emp.name).join(', '),true);

    if(mode==='official'&&new Set(selected.map(x=>x.cut)).size>1)
      note('Внимание, даты срезов различаются.',true);

    if(mode==='current'||mode==='group'||mode==='official'){
      const list=selected.map(x=>mode==='current'?x:Object.assign({},x,x[mode]));
      try{
        state.data=Object.assign({},d,{list});
        base();
      }finally{
        state.data=d;
      }
      if(!selected.length)body.textContent='Нет данных за выбранный период.';
    }else{
      base();
      body.innerHTML=all.map(comparison).join('')||'Нет сотрудников.';
    }
  };

  if(state.data)renderApp();
})();
