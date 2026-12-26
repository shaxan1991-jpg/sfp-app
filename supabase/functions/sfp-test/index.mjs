import {project,validate} from './engine.mjs'
const encoder=new TextEncoder()
const hex=bytes=>Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')
const telegramPublicKey='e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d'
export async function telegram(raw,botId,now=Date.now(),keyHex=telegramPublicKey) {
  if(!/^\d{5,15}$/.test(botId)||!raw||raw.length>8192)throw Error('AUTH')
  const p=new URLSearchParams(raw)
  if(new Set(p.keys()).size!==Array.from(p).length||[...p].some(([k,v])=>!/^[a-z0-9_]+$/.test(k)||/[\n\r]/.test(v)))throw Error('AUTH')
  const stamp=p.get('auth_date'),sig=p.get('signature')
  if(!/^\d{10}$/.test(stamp||'')||now/1000-Number(stamp)>3600||Number(stamp)>now/1000+60||!/^[a-zA-Z0-9_-]{86}={0,2}$/.test(sig||''))throw Error('AUTH')
  p.delete('hash');p.delete('signature');p.sort()
  const input=botId+':WebAppData\n'+Array.from(p,([k,v])=>k+'='+v).join('\n')
  const bytes=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))
  const key=await crypto.subtle.importKey('raw',Uint8Array.from(keyHex.match(/../g),x=>parseInt(x,16)),{name:'Ed25519'},false,['verify'])
  if(!await crypto.subtle.verify('Ed25519',key,bytes(sig),encoder.encode(input)))throw Error('AUTH')
  const user=JSON.parse(p.get('user')||'null')
  if(!Number.isSafeInteger(user?.id)||user.id<=0||user.is_bot)throw Error('AUTH')
  return 'tg:'+botId+':'+user.id
}
async function identity(req,env) {
  const lab=req.headers.get('x-sfp-lab'), init=req.headers.get('x-sfp-init')
  if(lab&&!init&&/^[a-f0-9]{64}$/.test(lab))
    return 'lab:'+hex(await crypto.subtle.digest('SHA-256',encoder.encode(lab)))
  if(init&&!lab)return await telegram(init,env('SFP_TEST_BOT_ID'))
  throw Error('AUTH')
}
async function rpc(principal,cmd,env){
  const key=JSON.parse(env('SUPABASE_SECRET_KEYS')||'{}').default || env('SUPABASE_SERVICE_ROLE_KEY')
  if(!key)throw Error('UNAVAILABLE')
  const headers={'Content-Type':'application/json',apikey:key}
  if(!key.startsWith('sb_secret_'))headers.Authorization='Bearer '+key
  const r=await fetch(env('SUPABASE_URL')+'/rest/v1/rpc/sfp_test_request',{
    method:'POST',headers,body:JSON.stringify({principal,cmd}),redirect:'error',signal:AbortSignal.timeout(9000)})
  if(!r.ok)throw Error('UNAVAILABLE')
  return r.json()
}
export async function handle(req,env,db=rpc) {
  const origin=req.headers.get('origin')
  const headers={'Cache-Control':'private, no-store','Vary':'Origin','X-Content-Type-Options':'nosniff'}
  const json=(obj,status=200)=>Response.json(obj,{status,headers})
  const fail=(error,status)=>json({ok:false,error},status)
  if(origin) {
    if(origin!=='https://shaxan1991-jpg.github.io')return fail('DENIED',403)
    headers['Access-Control-Allow-Origin']=origin
    headers['Access-Control-Allow-Headers']='content-type,x-sfp-init,apikey'
    headers['Access-Control-Allow-Methods']='POST,OPTIONS'
  }
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers})
  if(req.method!=='POST')return fail('POST_ONLY',405)
  let principal,cmd
  try{principal=await identity(req,env)}catch{return fail('AUTH',401)}
  try {
    if(!req.headers.get('content-type')?.startsWith('application/json')||Number(req.headers.get('content-length'))>100000)return fail('INVALID',400)
    const body=await req.text()
    if(body.length>80000)return fail('INVALID',400)
    cmd=validate(JSON.parse(body))
  } catch {return fail('INVALID',400)}
  try{return json(project(await db(principal,cmd,env),cmd))}
  catch(e){
    const byCode={INVALID:400,DENIED:403,CONFLICT:409,CLOSED:409}
    if(Object.hasOwn(byCode,e.message))return fail(e.message,byCode[e.message])
    return fail('UNAVAILABLE',503)
  }
}
if(typeof Deno!=='undefined')Deno.serve(req=>handle(req,k=>Deno.env.get(k)))
