import postgres from 'npm:postgres@3.4.7'
import {handle} from './core.mjs'
const sql=postgres(Deno.env.get('SUPABASE_DB_URL'),{prepare:false,max:1,idle_timeout:5,connect_timeout:6,onnotice:()=>{}})
const db={
 async bot(){
   const [r]=await sql`select bot_id from sfp_private.integration where singleton and read_enabled`
   return r?.bot_id
 },
 async read(actor,first,day){
   const [r]=await sql`select sfp_private.mobile_read(${actor},${first}::date,${day}::date) as payload
     where (select count(*) from sfp_private.roles where state='ready' and kind='ADMIN')=1
       and exists (select from sfp_private.roles where telegram_id=${actor} and state='ready' and kind='ADMIN')`
   return r?.payload?.role==='ADMIN' ? r.payload : null
 }
}
Deno.serve(req=>handle(req,db))
