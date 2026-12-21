import {withPrivateRoute} from '@/lib/private-route'
import {authenticateTelegramRequest} from '@/lib/telegram-auth'
import {db} from '@/lib/turso'
import {previewResolution,confirmResolution,previewChatResolution,confirmChatResolution,compensateAuthorizedMultimedia} from '@/lib/operational-recovery'
import {one,recoverySchema} from '@/lib/operational-recovery-schema'
export const dynamic='force-dynamic'
export const maxDuration=30
async function handle(request:Request){
 const auth=await authenticateTelegramRequest(request)
 if(auth.ok===false)return Response.json({error:auth.error},{status:auth.status})
 const admins=(process.env.STARS_REVIEW_ADMIN_IDS??'').split(',').map(s=>s.trim()).filter(s=>/^[1-9][0-9]{0,19}$/.test(s))
 if(!admins.includes(auth.telegramId))return Response.json({error:'forbidden'},{status:403})
 try{
  await recoverySchema(db)
  if(request.method==='GET'){
   const rows=await db.execute("SELECT incident_key,kind,reference,reason,evidence_version,first_at,last_at,resolved_at,alert_state FROM recovery_incidents WHERE resolved_at IS NULL ORDER BY first_at LIMIT 50")
   return Response.json({incidents:rows.rows})
  }
  const body=await request.json()
  if(!body||typeof body!=='object'||Array.isArray(body)||body.kind!==undefined&&!['chat','multimedia'].includes(body.kind))return Response.json({error:'invalid_resolution_input'},{status:400})
  if(body.action==='acknowledge'&&Object.keys(body).every(k=>['action','incident_key','evidence_sha256'].includes(k))&&typeof body.incident_key==='string'&&body.incident_key.length<=160&&/^[a-f0-9]{64}$/.test(body.evidence_sha256)){
   const result=await db.execute({sql:`UPDATE recovery_incidents SET resolved_at=unixepoch(),resolution_actor=?,resolution_evidence=?
    WHERE incident_key=? AND resolved_at IS NULL AND NOT(kind='multimedia' AND EXISTS(
     SELECT 1 FROM inventory_operation_results o WHERE o.id=CAST(recovery_incidents.reference AS INTEGER)
     AND o.status IN('pending','review') AND NOT EXISTS(SELECT 1 FROM recovery_resolutions r WHERE r.operation_id=o.id)
    ))`,args:[auth.telegramId,body.evidence_sha256,body.incident_key]})
   return Response.json({acknowledged:result.rowsAffected===1,economic_effect:false})
  }
  if(body.action==='compensate_undelivered'&&body.kind==='multimedia'&&
   Object.keys(body).every(k=>['action','kind','operation_id','owner','debit_ledger_id','units','evidence_sha256'].includes(k)))
   return Response.json(await compensateAuthorizedMultimedia(db,auth.telegramId,{operationId:body.operation_id,
    owner:body.owner,debitId:body.debit_ledger_id,units:body.units,evidence:body.evidence_sha256}))
  if(body.action==='preview'&&Object.keys(body).every(k=>['action','kind','operation_id','evidence_sha256','certify_definitive_non_delivery'].includes(k))&&body.certify_definitive_non_delivery===true)
   return Response.json(await (body.kind==='chat'?previewChatResolution(db,auth.telegramId,body.operation_id,body.evidence_sha256):previewResolution(db,auth.telegramId,body.operation_id,body.evidence_sha256)))
  if(body.action==='confirm'&&Object.keys(body).every(k=>['action','kind','token'].includes(k))&&typeof body.token==='string')
   return Response.json(await (body.kind==='chat'?confirmChatResolution:confirmResolution)(db,auth.telegramId,body.token))
  return Response.json({error:'invalid_resolution_input'},{status:400})
 }catch{return Response.json({error:'resolution_not_confirmed',retry_safe:false},{status:409})}
}
export const GET=withPrivateRoute('recovery',handle,'operator')
export const POST=withPrivateRoute('recovery',handle,'operator')
