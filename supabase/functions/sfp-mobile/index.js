import postgres from 'npm:postgres@3.4.7'
import {handle} from './core.mjs'
const sql=postgres(Deno.env.get('SUPABASE_DB_URL'),{prepare:false,max:1,idle_timeout:5,connect_timeout:6,onnotice:()=>{}})
const db={
 async bot(){
   const [r]=await sql`select bot_id from sfp_private.integration where singleton`
   return r?.bot_id
 },
 async save(actor,input){
   const [r]=await sql`select sfp_private.coord_write(${actor},${sql.json(input)}) as answer
     where sfp_private.pilot_allowed(${actor})`
   return r?.answer
 },
 async read(actor,first,day){
   const [r]=await sql`select sfp_private.pilot_mobile_read(${actor},${first}::date,${day}::date) as payload
     where sfp_private.pilot_allowed(${actor})`
   return r?.payload?.role==='ADMIN' ? r.payload : null
 }
}
Deno.serve(req=>handle(req,db))
