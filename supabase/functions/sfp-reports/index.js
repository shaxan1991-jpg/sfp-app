import postgres from 'npm:postgres@3.4.7'
import {handle} from './core.mjs'
const sql=postgres(Deno.env.get('SUPABASE_DB_URL'),{prepare:false,max:1,idle_timeout:5,connect_timeout:6,onnotice:()=>{}})
const db={
 async check(secret){
   const [row]=await sql`select exists(select from vault.decrypted_secrets where name='sfp_report_hook_v1'
     and sha256(convert_to(decrypted_secret,'UTF8'))=sha256(convert_to(${secret},'UTF8'))) as ok`
   return row.ok
 },
 async ingest([id,chat,u,m,s,c,e,meet,a,h]){
   const [r]=await sql`select sfp_private.ingest_report(${id},${chat},${u},${m},${s},${c},${e},${meet},${a},${h}) as state`
   return r.state
 },
 async bot(){
   const [r]=await sql`select bot_id from sfp_private.integration where read_enabled`
   return r?.bot_id
 },
 async month(actor,first){
   const [r]=await sql`select sfp_private.my_month(${actor},${first}::date) as card`
   return r.card
 }
}
Deno.serve(req=>handle(req,db))
