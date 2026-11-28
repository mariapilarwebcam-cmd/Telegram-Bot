import {query,one,atomic,type DB} from './operational-recovery-schema'
/** An uncertain send remains inspectable, never blindly resent. */
export async function sendRecoveryAlerts(db:DB,send:(text:string,signal:AbortSignal)=>Promise<string>,deadline:number){
 let processed=0,errors=0
 // Crash after claiming can include a successful Telegram send: preserve uncertainty.
 await query(db,"UPDATE recovery_incidents SET alert_state='uncertain' WHERE alert_state='sending' AND alert_at<unixepoch()-120")
 while(processed<2&&Date.now()+1000<deadline){
  const row=await atomic(db,async tx=>{
   const x=await one(tx,"SELECT incident_key,kind,reference,reason FROM recovery_incidents WHERE alert_state='pending' AND resolved_at IS NULL AND next_alert_at<=unixepoch() ORDER BY first_at,incident_key LIMIT 1")
   if(!x)return null
   const r=await query(tx,"UPDATE recovery_incidents SET alert_state='sending',alert_at=unixepoch() WHERE incident_key=? AND alert_state='pending'",[x.incident_key])
   return r.rowsAffected===1?x:null
  })
  if(!row)break
  processed++
  try{const id=await send('Taboo Realm: '+row.kind+' '+row.reference+' ? '+row.reason,AbortSignal.timeout(Math.max(1,Math.min(8000,deadline-Date.now()))))
   if(!/^[1-9][0-9]{0,19}$/.test(id))throw Error('alert_ack_invalid')
   await query(db,"UPDATE recovery_incidents SET alert_state='sent',alert_id=? WHERE incident_key=? AND alert_state='sending'",[id,row.incident_key])
  }catch{errors++;await query(db,"UPDATE recovery_incidents SET alert_state='uncertain' WHERE incident_key=? AND alert_state='sending'",[row.incident_key])}
 }
 return {processed,errors}
}
