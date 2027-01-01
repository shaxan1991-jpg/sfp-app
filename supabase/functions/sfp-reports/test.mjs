import {report,handle,telegram} from './core.mjs'
import assert from 'node:assert/strict'
const msg={message_id:23,date:1798743600,chat:{id:-23456,type:'group'},from:{id:12345,is_bot:false},text:'ECC 12\nMEET 3\nEA 1\nЧасы 5:30'}
const event={message:msg,update_id:319}
assert.deepEqual(report(event).slice(6),[12,3,1,5.5])
for (const patch of [{from:{id:12345,is_bot:true}},{sender_chat:{}},{forward_origin:{}},{text:'Привет'},{text:'ECC 1 ECC 2 EA 3'},{text:'/report@another_bot ECC 2 MEET 3'},{text:'ECC 1 EA 2 Часы 5:77'}])
 assert.equal(report({...event,message:{...msg,...patch}}),null)
assert.deepEqual(report({update_id:33,edited_message:{...msg,text:'/report@SFP_Samarkand_KPI_bot ECC 0 MEET 1 EA 0 Часы 7:30'}}).slice(6),[0,1,0,7.5])
const secret='f'.repeat(64)
let called=0
const db={check:async s=>s===secret,ingest:async a=>{called++;return 'stored'},bot:async()=>'123456',month:async()=>{throw Error()}}
async function run(path,data,headers={}){
 return (await handle(new Request('https://example.org/'+path,{method:'POST',body:JSON.stringify(data),headers:{'content-type':'application/json',...headers}}),db)).status
}
assert.equal(await run('report',event),401)
assert.equal(await run('report',event,{'x-telegram-bot-api-secret-token':'a'.repeat(64)}),403)
assert.equal(called,0)
assert.equal(await run('report',event,{'x-telegram-bot-api-secret-token':secret}),200)
assert.equal(called,1)
assert.equal(await run('month',{month:'2026-12'}),401)
assert.equal(await run('month',{month:'2026-12',staff_code:'other'},{'x-sfp-init':'bad'}),400)
assert.equal(await run('month',{month:'2026-12'},{'x-sfp-init':'bad'}),401)
const pair=await crypto.subtle.generateKey('Ed25519',true,['sign','verify'])
const pub=Buffer.from(await crypto.subtle.exportKey('raw',pair.publicKey)).toString('hex')
const now=Date.now(),entries={auth_date:Math.floor(now/1000),user:JSON.stringify({id:10001})}
const input='123456:WebAppData\nauth_date='+entries.auth_date+'\nuser='+entries.user
const signature=Buffer.from(await crypto.subtle.sign('Ed25519',pair.privateKey,Buffer.from(input))).toString('base64url')
const init=new URLSearchParams({...entries,signature}).toString()
assert.equal(await telegram(init,'123456',now,pub),'tg:123456:10001')
await assert.rejects(telegram(init,'123457',now,pub))
await assert.rejects(telegram(init,'123456',now+601000,pub))
await assert.rejects(telegram(init.replace('10001','20002'),'123456',now,pub))
await assert.rejects(telegram(init+'&user=xyz','123456',now,pub))
console.log('All checks passed')
