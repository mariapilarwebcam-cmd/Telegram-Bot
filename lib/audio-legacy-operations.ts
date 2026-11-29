import {claimCommercialAudio,bindCommercialAudio} from './commercial-audio'
import {resolutionReply,reopenVerifiedArtifact} from './operational-recovery'
// BL08 adapter for the existing 009/012/020 contract. No legacy economic fallback.
import {randomUUID} from 'node:crypto'
import {findOperation,getOperation,markProviderStarted,markProviderFinished,markGenerated,markStored,markReview,
 type InventoryOperationRow,type InventoryOperationTx} from './inventory-operations'
import {reserveMultimedia,acquireMultimediaLease,renewMultimediaLease,withMultimediaLease,multimediaPublicationTx,
 requireMultimediaCompatibility,readPublicMultimediaReplay,compensateMultimedia,
 type MultimediaDB,type MultimediaFunding,type MultimediaLease} from './multimedia-operations'
import {isOfficialCharacter} from './character-catalog'
import {getLevelFromMessages,getAudioCost} from './levels'

export type AudioLegacyInput={owner:string;characterId:number;requestId:string;fingerprint:string;audioTokenOnly?:boolean;commercialOpportunityId?:string}
export type AudioLegacySelection={character:any;user:any;level:number;messageCount:number;funding:MultimediaFunding;source:'inventory'|'vip'|'gems'|'promotion';cost:number;commercial?:{id:string;promo:boolean;presentationLevel:number}}
export type AudioSnapshot={messages:Array<{role:string;content:string}>;prompt:string;level:number;lang:'es'|'en';gender:'female'|'male'}
export type AudioLegacyPlan=Record<string,any>&{audioSnapshot:AudioSnapshot;providerConfig?:Record<string,unknown>;storageNamespace:string}
export type AudioLegacyPhrase={text:string;emotion:string;exaggeration:number}
export type AudioLegacyAttempt={attemptId:string;phase:'phrase'|'tts'}
export type AudioLegacyManifest={key:string;sha256:string;bytes:number;namespace:string}
export type AudioLegacyStored={key:string;base64?:string}
export type AudioLegacyReply={status:number;body:Record<string,unknown>}
export type AudioLegacyDependencies={
 db:MultimediaDB;ready():boolean
 prepare(tx:InventoryOperationTx,selection:AudioLegacySelection):Promise<AudioLegacyPlan>
 generatePhrase(plan:AudioLegacyPlan,attempt:AudioLegacyAttempt,signal:AbortSignal):Promise<AudioLegacyPhrase>
 tts(phrase:AudioLegacyPhrase,plan:AudioLegacyPlan,attempt:AudioLegacyAttempt,signal:AbortSignal):Promise<string>
 store(id:number,data:string,plan:AudioLegacyPlan,onPrepared:(manifest:AudioLegacyManifest)=>Promise<void>,signal:AbortSignal):Promise<AudioLegacyStored>
 recover(manifest:AudioLegacyManifest,plan:AudioLegacyPlan,signal:AbortSignal):Promise<AudioLegacyStored>
 // The existing publisher writes message + parent in this transaction; callback
 // commits the durable result immediately before its parent publication update.
 publish(tx:InventoryOperationTx,input:{operation:InventoryOperationRow;plan:AudioLegacyPlan;selection:AudioLegacySelection;detail:any},beforePublish:(result:Record<string,unknown>)=>Promise<void>):Promise<void>
}
const sql=(tx:InventoryOperationTx,query:string,args:any[]=[])=>tx.execute({sql:query,args})
const one=async(tx:InventoryOperationTx,query:string,args:any[]=[]) => (await sql(tx,query,args)).rows[0]
const uuid=(value:unknown)=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
export const audioLegacyOperationsEnabled=()=>process.env.MULTIMEDIA_LEGACY_OPERATIONS_ENABLED==='true'&&process.env.AUDIO_LEGACY_OPERATIONS_ENABLED==='true'
function validCycle(marker:unknown):marker is string{
 if(typeof marker!=='string'||!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(marker))return false
 const parsed=Date.parse(marker+'Z')
 return Number.isFinite(parsed)&&new Date(parsed).toISOString().slice(0,19).replace('T',' ')===marker
}
export async function selectLegacyAudioEconomy(tx:InventoryOperationTx,input:AudioLegacyInput):Promise<AudioLegacySelection>{
 const character=await one(tx,'SELECT * FROM user_characters WHERE id=? AND telegram_id=?',[input.characterId,input.owner])
 if(!character)throw Error('character_not_found')
 if(!isOfficialCharacter(character.gender,character.archetype))throw Error('character_archived')
 const user=await one(tx,'SELECT * FROM users WHERE telegram_id=?',[input.owner])
 if(!user)throw Error('user_not_found')
 const messageCount=Number((await one(tx,"SELECT COUNT(*) AS n FROM conversation_history WHERE telegram_id=? AND character_id=? AND role='user'",[input.owner,input.characterId])).n)
 if(!Number.isSafeInteger(messageCount)||messageCount<0)throw Error('audio_context_unavailable')
 const level=getLevelFromMessages(messageCount).level,cost=getAudioCost(level)
 const commercial=await claimCommercialAudio(tx,input,character,level)
 if(commercial?.promo)return {character,user,level,messageCount,funding:{kind:'free'},source:'promotion',cost:0,commercial}
 const stock=await sql(tx,"SELECT item_key FROM user_inventory WHERE user_id=? AND item_type='audio_token' ORDER BY id",[input.owner])
 const token=stock.rows.find(r=>typeof r.item_key==='string'&&r.item_key.trim().length>0)
 if(stock.rows.length&&!token)throw Error('inventory_legacy_invalid')
 if(token)return {character,user,level,messageCount,funding:{kind:'inventory',itemType:'audio_token',itemKey:token.item_key},source:'inventory',cost:0,...(commercial?{commercial}:{})}
 if(input.audioTokenOnly)throw Error('audio_token_unavailable')
 const vip=await one(tx,"SELECT id FROM subscriptions WHERE telegram_id=? AND status='active' AND expires_at>datetime('now') ORDER BY expires_at DESC LIMIT 1",[input.owner])
 if(vip){
  let tokens=user.audio_tokens,marker=user.audio_last_refill_at
  // Preserve the existing one-unit VIP initialization, now in the same debit TX.
  if(tokens===null||marker===null){
   const row=await one(tx,"UPDATE users SET audio_tokens=1,audio_last_refill_at=datetime('now') WHERE telegram_id=? RETURNING audio_tokens,audio_last_refill_at",[input.owner])
   if(!row)throw Error('audio_vip_initialization_failed')
   tokens=row.audio_tokens;marker=row.audio_last_refill_at
  }
  if(!Number.isSafeInteger(tokens)||tokens<0||tokens>5||!validCycle(marker))throw Error('audio_vip_cycle_invalid')
  const elapsed=await one(tx,"SELECT CAST(julianday('now')-julianday(?) AS INTEGER) AS days",[marker])
  if(!elapsed||!Number.isSafeInteger(elapsed.days))throw Error('audio_vip_refill_unavailable')
  const days=Math.max(0,elapsed.days)
  if(days>0){
   tokens=Math.min(5,tokens+days)
   const changed=await one(tx,"UPDATE users SET audio_tokens=?,audio_last_refill_at=CASE WHEN ?>=5 THEN datetime('now') ELSE datetime(audio_last_refill_at,'+'||?||' days') END WHERE telegram_id=? RETURNING audio_last_refill_at",[tokens,tokens,days,input.owner])
   if(!changed||!validCycle(changed.audio_last_refill_at))throw Error('audio_vip_refill_failed')
  }
  if(tokens>0)return {character,user,level,messageCount,funding:{kind:'vip_audio'},source:'vip',cost:0,...(commercial?{commercial}:{})}
 }
 if(!Number.isSafeInteger(user.purchased_gems)||user.purchased_gems<cost)throw Error('insufficient_gems')
 return {character,user,level,messageCount,funding:{kind:'gems',units:cost},source:'gems',cost,...(commercial?{commercial}:{})}
}
type Identity=Omit<AudioLegacyInput,'fingerprint'|'audioTokenOnly'>&{fingerprint?:string}
async function previous(input:Identity,deps:AudioLegacyDependencies){
 if(!await one(deps.db,"SELECT name FROM sqlite_master WHERE name='inventory_operation_results'"))return null
 const operation=await findOperation(deps.db,input.owner,'audio',input.requestId)
 if(!operation)return null
 if(operation.character_id!==input.characterId||(input.fingerprint!==undefined&&operation.request_fingerprint!==input.fingerprint))throw Error('operation_conflict')
 if(!await one(deps.db,'SELECT id FROM user_characters WHERE id=? AND telegram_id=?',[input.characterId,input.owner]))throw Error('character_not_found')
 const hasDetails=await one(deps.db,"SELECT name FROM sqlite_master WHERE name='multimedia_operation_details'")
 const detail=hasDetails?await one(deps.db,'SELECT * FROM multimedia_operation_details WHERE operation_id=?',[operation.id]):null
 return {operation,detail}
}
async function reply(input:Identity,deps:AudioLegacyDependencies):Promise<AudioLegacyReply>{
 const response=await readPublicMultimediaReplay(deps.db,input.owner,'audio',input.requestId)
 if(response.status===200){
  const resolved=await resolutionReply(deps.db,input.owner,'audio',input.requestId);if(resolved)return resolved
 const found=await previous(input,deps),audio=await one(deps.db,'SELECT * FROM inventory_audio_details WHERE operation_id=?',[found!.operation.id])
  if(!audio||audio.phrase_state!=='finished'||audio.tts_state!=='finished')throw Error('audio_result_inconsistent')
  const terms=JSON.parse(String(found!.detail.snapshot_json)).terms,selection=terms.economicSelection
  Object.assign(response.body,{audio_text:audio.phrase_text,emotion:audio.emotion,level:terms.plan.audioSnapshot.level,cost:selection.cost,free_token_used:selection.source==='inventory',vip_token_used:selection.source==='vip',idempotency_scope:'multimedia_legacy_v1'})
 }
 return response
}
async function publish(input:Identity,deps:AudioLegacyDependencies,lease:MultimediaLease){
 await withMultimediaLease(deps.db,lease,async(tx,permit)=>{
  const operation=await getOperation(tx,lease.operationId),d=await one(tx,'SELECT snapshot_json FROM multimedia_operation_details WHERE operation_id=?',[operation.id]),detail=await one(tx,'SELECT * FROM inventory_audio_details WHERE operation_id=?',[operation.id])
  const terms=JSON.parse(String(d.snapshot_json)).terms
  if(detail?.phrase_state!=='finished'||detail?.tts_state!=='finished')throw Error('audio_publication_evidence_incomplete')
  await deps.publish(multimediaPublicationTx(tx,permit),{operation,plan:terms.plan,selection:terms.economicSelection,detail},async result=>{
   await sql(tx,'UPDATE multimedia_operation_details SET result_json=? WHERE operation_id=?',[JSON.stringify(result),operation.id])
  })
 })
 return reply(input,deps)
}
async function stored(deps:AudioLegacyDependencies,lease:MultimediaLease,value:AudioLegacyStored){
 if(value.key!=='private-audio/v1/operations/'+lease.operationId+'.wav')throw Error('audio_storage_reference_invalid')
 await withMultimediaLease(deps.db,lease,(tx,permit)=>permit('operation',()=>markStored(tx,{operationId:lease.operationId,audio:{audioR2Key:value.key}})))
}
async function recover(input:Identity,deps:AudioLegacyDependencies,found:NonNullable<Awaited<ReturnType<typeof previous>>>):Promise<AudioLegacyReply>{
 if(found.operation.status!=='pending'&&!(found.operation.status==='review'&&found.detail.artifact_manifest_json))return reply(input,deps)
 const lease=await acquireMultimediaLease(deps.db,found.operation.id,300)
 if(!lease)return reply(input,deps)
 const terms=JSON.parse(String(found.detail.snapshot_json)).terms
 if(found.detail.artifact_manifest_json){
  // Replay can only verify existing private bytes and publish the same artifact.
  // Missing bytes are not evidence of definitive provider/storage failure.
  try{
   const manifest=JSON.parse(String(found.detail.artifact_manifest_json))
   if(manifest.namespace!==terms.plan.storageNamespace)throw Error('audio_storage_namespace_changed')
   const value=await deps.recover(manifest,terms.plan,AbortSignal.timeout(30000))
   if(found.operation.status==='review')await reopenVerifiedArtifact(deps.db,lease,String(found.detail.artifact_manifest_json))
   await renewMultimediaLease(deps.db,lease,300)
   if(found.operation.stored_at===null)await stored(deps,lease,value)
   return await publish(input,deps,lease)
  }catch{return reply(input,deps)}
 }
 if(found.operation.provider_started_at!==null){
  await withMultimediaLease(deps.db,lease,(tx,permit)=>permit('operation',()=>markReview(tx,{operationId:lease.operationId,reason:'provider_outcome_unknown'})))
 }else await compensateMultimedia(deps.db,lease)
 return reply(input,deps)
}
export async function reconcileLegacyAudioOperation(input:Identity,deps:AudioLegacyDependencies):Promise<AudioLegacyReply|null>{
 const resolved=await resolutionReply(deps.db,input.owner,'audio',input.requestId);if(resolved)return resolved
 const found=await previous(input,deps)
 if(found&&!found.detail)return null // Existing 3.3 identity belongs to its publisher.
 return found?recover(input,deps,found):{status:409,body:{error:'operation_unknown',retry_safe:false}}
}
export async function handleLegacyAudioOperation(input:AudioLegacyInput,deps:AudioLegacyDependencies):Promise<AudioLegacyReply|null>{
 const resolved=await resolutionReply(deps.db,input.owner,'audio',input.requestId);if(resolved)return resolved
 const found=await previous(input,deps)
 if(found)return found.detail?recover(input,deps,found):null
 if(!audioLegacyOperationsEnabled())return {status:503,body:{error:'audio_legacy_operations_disabled',retry_safe:false}}
 if(!uuid(input.requestId))return {status:400,body:{error:'request_id_required'}}
 if(!deps.ready())return {status:503,body:{error:'audio_services_unavailable'}}
 let selection!:AudioLegacySelection,plan!:AudioLegacyPlan,lease:MultimediaLease|undefined
 const reservation=await reserveMultimedia(deps.db,{owner:input.owner,kind:'audio',requestId:input.requestId,characterId:input.characterId,fingerprint:input.fingerprint,funding:{kind:'free'},snapshot:{},prepare:async tx=>{
  await requireMultimediaCompatibility(tx)
  selection=await selectLegacyAudioEconomy(tx,input)
  plan=await deps.prepare(tx,selection)
  const a=plan.audioSnapshot
  if(!a||a.level!==selection.level||a.gender!==selection.character.gender||!['es','en'].includes(a.lang)||typeof a.prompt!=='string'||!a.prompt.trim()||!Array.isArray(a.messages)||!a.messages.length||a.messages.some(m=>!m||!['user','assistant'].includes(m.role)||typeof m.content!=='string')||typeof plan.storageNamespace!=='string'||!plan.storageNamespace||plan.storageNamespace.length>256)throw Error('audio_plan_invalid')
  return {funding:selection.funding,snapshot:{economicSelection:selection,plan}}
 },onReserved:async(tx,id)=>{
  await bindCommercialAudio(tx,input,id)
  const token=randomUUID(),claim=await one(tx,'UPDATE multimedia_operation_details SET lease_token=?,fence=fence+1,lease_until=unixepoch()+300 WHERE operation_id=? AND lease_token IS NULL RETURNING fence',[token,id])
  if(!claim)throw Error('audio_initial_lease_unavailable')
  lease={operationId:id,token,fence:Number(claim.fence)}
  const permitted=await sql(tx,"UPDATE multimedia_operation_details SET write_scope='audio' WHERE operation_id=? AND lease_token=? AND fence=? AND lease_until>unixepoch() AND write_scope IS NULL",[id,token,lease.fence])
  if(permitted.rowsAffected!==1)throw Error('audio_initial_permit_unavailable')
  await sql(tx,'INSERT INTO inventory_audio_details(operation_id,snapshot_json) VALUES(?,?)',[id,JSON.stringify(plan.audioSnapshot)])
 }})
 if(reservation.replay){const prior=await previous(input,deps);if(!prior?.detail)throw Error('audio_operation_missing');return recover(input,deps,prior)}
 if(!lease)return reply(input,deps)
 try{
  const attempt=await withMultimediaLease(deps.db,lease,async(tx,permit)=>{
   const started=await permit('operation',()=>markProviderStarted(tx,lease!.operationId))
   if(started.kind!=='started')throw Error('audio_provider_already_started')
   await permit('audio',()=>sql(tx,"UPDATE inventory_audio_details SET phrase_state='started' WHERE operation_id=? AND phrase_state='queued'",[lease!.operationId]))
   return started.attemptId
  })
  const signal=AbortSignal.timeout(45000)
  const phrase=await deps.generatePhrase(plan,{attemptId:attempt,phase:'phrase'},signal)
  if(typeof phrase.text!=='string'||!phrase.text.trim()||typeof phrase.emotion!=='string'||!phrase.emotion.trim()||!Number.isFinite(phrase.exaggeration)||phrase.exaggeration<0||phrase.exaggeration>1)throw Error('audio_phrase_invalid')
  await renewMultimediaLease(deps.db,lease,300)
  await withMultimediaLease(deps.db,lease,async(tx,permit)=>{
   await permit('audio',()=>sql(tx,"UPDATE inventory_audio_details SET phrase_state='finished',phrase_text=?,emotion=?,exaggeration=? WHERE operation_id=? AND phrase_state='started'",[phrase.text,phrase.emotion,phrase.exaggeration,lease!.operationId]))
   await permit('audio',()=>sql(tx,"UPDATE inventory_audio_details SET tts_state='started' WHERE operation_id=? AND phrase_state='finished' AND tts_state='queued'",[lease!.operationId]))
  })
  signal.throwIfAborted()
  const data=await deps.tts(phrase,plan,{attemptId:attempt,phase:'tts'},signal)
  await renewMultimediaLease(deps.db,lease,300)
  await withMultimediaLease(deps.db,lease,async(tx,permit)=>{
   await permit('operation',()=>markProviderFinished(tx,{operationId:lease!.operationId}))
   await permit('operation',()=>markGenerated(tx,lease!.operationId))
   await permit('audio',()=>sql(tx,"UPDATE inventory_audio_details SET tts_state='finished' WHERE operation_id=? AND tts_state='started'",[lease!.operationId]))
  })
  const value=await deps.store(lease.operationId,data,plan,async manifest=>{
   if(manifest.namespace!==plan.storageNamespace||manifest.key!=='private-audio/v1/operations/'+lease!.operationId+'.wav')throw Error('audio_storage_namespace_changed')
   await withMultimediaLease(deps.db,lease!,async tx=>{await sql(tx,'UPDATE multimedia_operation_details SET artifact_manifest_json=? WHERE operation_id=?',[JSON.stringify(manifest),lease!.operationId])})
  },signal)
  await renewMultimediaLease(deps.db,lease,300)
  await stored(deps,lease,value)
  const response=await publish(input,deps,lease)
  return response
 }catch{
  const prior=await previous(input,deps)
  if(!prior?.detail)throw Error('audio_operation_missing')
  if(prior.operation.status==='pending'&&!prior.detail.artifact_manifest_json){
   if(prior.operation.provider_started_at===null)await compensateMultimedia(deps.db,lease)
   else await withMultimediaLease(deps.db,lease,(tx,permit)=>permit('operation',()=>markReview(tx,{operationId:lease!.operationId,reason:'provider_outcome_unknown'}))).catch(()=>{})
  }
  return reply(input,deps)
 }
}
