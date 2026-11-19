import { randomUUID } from 'node:crypto'
import { atomic,automationSchema,one,query,type AutomationDB } from './automation-schema'

type Job='tags'|'triggers'
const config={tags:{table:'user_tag_scores',a:'user_id',b:'tag',value:'score',factor:0.95},triggers:{table:'learned_triggers',a:'word',b:'type',value:'weight',factor:0.98}} as const
export async function runDecay(db:AutomationDB,job:Job,options:{batchSize?:number;maxBatches?:number;deadline?:number}={}){
 await automationSchema(db)
 const size=options.batchSize??5000,batches=options.maxBatches??5,deadline=options.deadline??Date.now()+45000
 if(!Number.isSafeInteger(size)||size<1||size>5000||!Number.isSafeInteger(batches)||batches<1||batches>5)throw Error('maintenance_invalid_limits')
 const token=randomUUID(),c=config[job]
 const run=await atomic(db,async tx=>{
  const {period}=await one(tx,'SELECT unixepoch()/86400*86400 AS period')
  await query(tx,"UPDATE maintenance_runs SET status='superseded',lease_token=NULL,lease_until=NULL,updated_at=unixepoch() WHERE job=? AND period<? AND status IN('pending','running')",[job,period])
  await query(tx,'INSERT INTO maintenance_runs(id,job,period,policy_version) VALUES(?,?,?,1) ON CONFLICT(job,period) DO NOTHING',[randomUUID(),job,period])
  return one(tx,"UPDATE maintenance_runs SET status='running',lease_token=?,lease_until=unixepoch()+120,fence=fence+1,updated_at=unixepoch() WHERE job=? AND period=? AND status IN('pending','running') AND COALESCE(lease_until,0)<=unixepoch() RETURNING *",[token,job,period])
 })
 if(!run)return {processed:0,claimed:false,completed:false}
 const check=async(tx:any)=>{if(!await one(tx,"SELECT id FROM maintenance_runs WHERE id=? AND status='running' AND lease_token=? AND fence=? AND lease_until>unixepoch() AND period=unixepoch()/86400*86400",[run.id,token,run.fence]))throw Error('maintenance_lease_lost')}
 let processed=0,completed=false
 for(let i=0;i<batches&&Date.now()<deadline;i++){
  const result=await atomic(db,async tx=>{
   await check(tx)
   const rows=await query(tx,`SELECT s.${c.a} key_a,s.${c.b} key_b FROM ${c.table} s
    WHERE typeof(s.${c.a})='text' AND length(s.${c.a})>0 AND typeof(s.${c.b})='text' AND length(s.${c.b})>0
    AND typeof(s.${c.value}) IN('integer','real') AND s.${c.value}>0 AND s.${c.value}<=9007199254740991
    AND NOT EXISTS(SELECT 1 FROM maintenance_items m WHERE m.run_id=? AND m.key_a=s.${c.a} AND m.key_b=s.${c.b})
    ORDER BY s.${c.a},s.${c.b} LIMIT ?`,[run.id,size])
   if(!rows.rows.length){await query(tx,"UPDATE maintenance_runs SET status='completed',lease_token=NULL,lease_until=NULL,updated_at=unixepoch() WHERE id=? AND lease_token=? AND fence=?",[run.id,token,run.fence]);return {count:0,completed:true}}
   const keys=JSON.stringify(rows.rows.map((r:any)=>[r.key_a,r.key_b]))
   await query(tx,`UPDATE ${c.table} SET ${c.value}=CASE WHEN ${c.value}*${c.factor}<0.1 THEN 0 ELSE ${c.value}*${c.factor} END${job==='tags'?',updated_at=unixepoch()':''}
    WHERE (${c.a},${c.b}) IN (SELECT json_extract(j.value,'$[0]'),json_extract(j.value,'$[1]') FROM json_each(?) j)`,[keys])
   await query(tx,"INSERT INTO maintenance_items(run_id,key_a,key_b,lease_token,fence) SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1]'),?,? FROM json_each(?)",[run.id,token,run.fence,keys])
   await check(tx)
   return {count:rows.rows.length,completed:false}
  })
  processed+=result.count;completed=result.completed;if(completed)break
 }
 if(!completed)await atomic(db,async tx=>{await check(tx);await query(tx,"UPDATE maintenance_runs SET status='pending',lease_token=NULL,lease_until=NULL,updated_at=unixepoch() WHERE id=? AND lease_token=? AND fence=?",[run.id,token,run.fence])})
 return {processed,claimed:true,completed}
}
// Only canonical UTC text. NULL, numeric dates, invalid dates and offsets are retained.
export const EXPIRE_SUBSCRIPTIONS_SQL=`UPDATE subscriptions SET status='expired' WHERE status='active' AND typeof(expires_at)='text'
 AND ((length(expires_at)=19 AND datetime(expires_at,'+0 seconds')=expires_at)
 OR (length(expires_at)=24 AND strftime('%Y-%m-%dT%H:%M:%fZ',expires_at,'+0 seconds')=expires_at))
 AND unixepoch(expires_at)<=unixepoch()`
