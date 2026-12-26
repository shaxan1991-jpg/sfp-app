// No personal data in Telegram message text. The caller cannot supply recipients or messages.
const titles={
 clock:'Пора проверить смену и дневные результаты.',
 plan:'Обновился график смен.',
 quiz:'Началось тестирование после брифа.',
 partial:'Нужны дополнительные данные по отчёту.',
 job:'Назначено полевое обучение.',
 file:'К полевому обучению прикрепили отчёт.',
 material:'В библиотеке новый материал.',
 snapshot:'Обновились показатели.'
}
export async function notify(req,env,queue,send=fetch){
 const bot=env('SFP_TEST_BOT_ID'),token=env('SFP_TEST_BOT_TOKEN'),secret=env('SFP_TEST_RELAY_SECRET')
 if(req.headers.get('origin')||env('SFP_TEST_NOTIFICATIONS')!=='enabled'||!secret||secret.length<32||
   req.headers.get('x-sfp-relay')!==secret||!/^\d{5,15}$/.test(bot)||!token?.startsWith(bot+':')||!/^\d+:[a-zA-Z0-9_-]{30,}$/.test(token))throw Error('AUTH')
 const rows=await queue({bot})
 let sent=0
 await Promise.all(rows.map(async r=>{
   let delivered=false
   try{
     if(!/^\d+$/.test(r.recipient))throw Error()
     const text=(titles[r.kind]||'Новое уведомление.')+' Открой тестовый кабинет SFP.'
     const res=await send('https://api.telegram.org/bot'+token+'/sendMessage',{method:'POST',redirect:'error',
       headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:r.recipient,text}),signal:AbortSignal.timeout(7000)})
     delivered=res.ok&&(await res.json()).ok===true
     if(delivered)sent++
   }catch{/* Unknown delivery outcomes are held for review to avoid duplicates. */}
   await queue({bot,ack:r.notice,delivered})
 }))
 return {ok:true,sent,attempted:rows.length}
}
