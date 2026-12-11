import {createHash} from 'node:crypto'
import type { Client } from '@libsql/client'
export type AutomationDB=Pick<Client,'execute'|'transaction'>
export type AutomationSQL={execute:(input:any)=>Promise<any>}
const signatures:Record<string,string>={"maintenance_runs":"8053f86257faf4f77f25e811d5b7a726a5be50a7e184cb894124dc77715e5a70","maintenance_runs_due":"e8681de4de30e1153c6ec7fc992155b11e0dab5e286e4f8e00753ffef4b21209","maintenance_items":"235de951979ed1b3445a98c5cf4b49e2c5ad708af43253672f5fd13ba8c0c6f2","notification_preferences":"39ed825ac76aadeac66343457884d088c6e8793bbab460c57c08bedd2b87e5e1","proactive_deliveries":"9ce43e8c33cafa38b7682ffebdb11115bc4f3b296ef7c28a5ada1a3ecc6741f1","proactive_one_open":"96ddb8a9c1ab725db9fbe14f3d20cf70abbb72521a31af3ffacf6dcf21231c7b","proactive_due":"06246b481c8f1ec03283731fb14e7e9cfcd97a0d828c7266e637e2f04a3ec4f6","proactive_delivery_attempts":"509e2a65c80ab93cafbc290e0cb508d955c6709db029e1b33a711bdc52a2b9ef","maintenance_run_initial":"279fd63cdc69c406c5af30010c7224f42d8269b752eaa4b6c705f565075cb003","maintenance_run_identity":"15b3bd25f94d9e7a628c086084b8e997b47ef486fed744ec943c2ccab05c8fd2","maintenance_run_transition":"be6e19bfb451a507f22be9cc34332b826204c13c4129a27743ade1836b37889d","maintenance_item_fence":"7e117abd5e5a9337e534bf6247bc9f09219feda690917433ae1563c40692fbf6","preference_version":"31b594377944c707bdc59ddad027e6faa0b5a2606781efed3f3e908b947e4ed0","proactive_identity":"2e468516e7411af20536747c9377a7d9d9fa0fde2fefdd9c95ab1e97db6c5b69","proactive_initial":"92eb9cdf5f8c8e5c5931604e8617ea9f9cdaf1e84631ba8c5cdb2b7b9a98a4b9","proactive_transition":"28ac4ae952595ca2ff16dfeb4fbf8155a0cf634ace319fc5201307926a97c8f9","proactive_attempt_insert":"323f9ca2f120d97decd786194d075632ae66a4a4cd7172a8a82222eec1a59f24","proactive_attempt_update":"e8ebdc7f8d58128706f4dbfdae535ebbfdbeb321172260d53137895d9eecb438","maintenance_runs_no_delete":"ecb35f63679e03cb65f2957a51077b97049c73fce8ba8b76a92691feb616b121","maintenance_items_no_delete":"f5da032b3c6896e38f87049ca9056952c2b5f78862e42534a8a0cee771273341","notification_preferences_no_delete":"0e1ae4275818c011949b72f68a5f5a44651143ccd18dd459120f82627f47c8e0","proactive_deliveries_no_delete":"f2ddc32ced0c7ff650532538f067a318512167e6019033356b15c3a7bd99efc1","proactive_delivery_attempts_no_delete":"671c6013449979f815885b6dd9ebf2cc9f40ac72379ecdbe613af0bf5e0b7d8a","maintenance_item_immutable":"4139b36c3de0e12d31afa3983062a7ac335be6dd10178110d1f4fd1cf4dd7139"}
export const objects=["maintenance_runs","maintenance_runs_due","maintenance_items","notification_preferences","proactive_deliveries","proactive_one_open","proactive_due","proactive_delivery_attempts","maintenance_run_initial","maintenance_run_identity","maintenance_run_transition","maintenance_item_fence","preference_version","proactive_identity","proactive_initial","proactive_transition","proactive_attempt_insert","proactive_attempt_update","maintenance_runs_no_delete","maintenance_items_no_delete","notification_preferences_no_delete","proactive_deliveries_no_delete","proactive_delivery_attempts_no_delete","maintenance_item_immutable"]
export const query=async(tx:AutomationSQL,sql:string,args:any[]=[])=>tx.execute({sql,args})
const proactive040:Record<string,string>={
 proactive_one_open:'8ede0e965b80b57240312e101c25a3dec42c436238e60ddd6cdcd041ea7d2711',
 proactive_initial:'c0367edfaf252bf740e2cb25d73ceef0f3485f834a7a7d6a6e31368210d3cb25',
}
export const one=async(tx:AutomationSQL,sql:string,args:any[]=[]) => (await query(tx,sql,args)).rows[0]
export async function atomic<T>(db:AutomationDB,work:(tx:AutomationSQL)=>Promise<T>):Promise<T>{
 const tx=await db.transaction('write');try{const result=await work(tx);await tx.commit();return result}catch(error){await tx.rollback().catch(()=>{});throw error}
}
export async function automationSchema(db:AutomationSQL){
 if(Number((await query(db,'PRAGMA foreign_keys')).rows[0]?.foreign_keys)!==1)throw Error('automation_foreign_keys_unavailable')
 const found=await query(db,"SELECT name,sql FROM sqlite_schema WHERE name IN ("+objects.map(()=>'?').join(',')+")",objects)
 if(found.rows.length!==objects.length)throw Error('automation_schema_unavailable')
 const actual=Object.fromEntries(found.rows.map((r:any)=>[r.name,typeof r.sql==='string'?createHash('sha256').update(r.sql.replace(/\s+/g,' ').trim()).digest('hex'):null]))
 const upgraded=Object.entries(proactive040).every(([name,signature])=>actual[name]===signature)
 const expected=upgraded?{...signatures,...proactive040}:signatures
 if(objects.some(name=>actual[name]!==expected[name]))throw Error('automation_schema_incompatible')
 for(const sql of ['SELECT job,period,lease_token,fence FROM maintenance_runs LIMIT 0','SELECT run_id,key_a,key_b FROM maintenance_items LIMIT 0','SELECT user_id,enabled,timezone,version FROM notification_preferences LIMIT 0','SELECT snapshot_json,attempt_count,counter_applied_at FROM proactive_deliveries LIMIT 0','SELECT started_at,outcome,telegram_message_id FROM proactive_delivery_attempts LIMIT 0'])await query(db,sql)
 return {proactiveConversationReady:upgraded}
}
export function utcEpoch(value:unknown):number|null{
 if(typeof value!=='string')return null
 const sql=/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value),iso=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
 if(!sql&&!iso)return null
 const canonical=sql?value.replace(' ','T')+'.000Z':value,n=Date.parse(canonical)
 return Number.isFinite(n)&&new Date(n).toISOString()===canonical?Math.floor(n/1000):null
}
