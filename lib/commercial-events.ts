import { commercialPhotosEnabled,commercialPhotoPoolEnabled,commercialPhotoStorageReady } from '@/lib/commercial-activation'
export { commercialPhotosEnabled,commercialPhotoPoolEnabled,commercialPhotoStorageReady,commercialPhotoGenerationReady } from '@/lib/commercial-activation'
import type { Client } from '@libsql/client'
import { randomUUID } from 'node:crypto'
import type { PhotoSQL } from '@/lib/photo-rights'
export type CommercialEpoch={image_floor:number;offer_floor:number;message_floor:number;token:string}
const names=['commercial_epoch','commercial_events','commercial_preferences','commercial_event_receipts']
export async function commercialEpoch(tx:PhotoSQL):Promise<CommercialEpoch|null>{
 const tables=await tx.execute({sql:`SELECT name FROM sqlite_schema WHERE type='table' AND name IN (${names.map(()=>'?').join(',')})`,args:names})
 if(!tables.rows.length)return null
 if(tables.rows.length!==names.length)throw Error('commercial_schema_incomplete')
 const row=await tx.execute({sql:'SELECT image_floor,offer_floor,message_floor,token FROM commercial_epoch WHERE id=1 AND version=14',args:[]})
 if(row.rows.length!==1)throw Error('commercial_schema_incomplete')
 // A partial CREATE/old incompatible table must fail before economic writes.
 for(const sql of ['SELECT event_key,user_id,character_id,kind,photo_id,image_id,offer_id,message_id,operation_id,operation_ref,payment_mode,gems_delta,cash_minor,cash_currency,estimated_cost_microusd,estimate_basis,tags_json,payload_json FROM commercial_events LIMIT 0','SELECT user_id,character_id,tag,signal,sample_count FROM commercial_preferences LIMIT 0','SELECT event_id,processor_version FROM commercial_event_receipts LIMIT 0'])await tx.execute({sql,args:[]})
 return row.rows[0] as unknown as CommercialEpoch
}
export async function assertCommercialImage(tx:PhotoSQL,imageId:number){const epoch=await commercialEpoch(tx);if(epoch&&imageId<=epoch.image_floor)throw Error('commercial_test_history_excluded');return epoch}
export type CommercialEvent={key:string;userId:string;characterId:number;kind:string;photoId?:string;imageId?:number;offerId?:number;messageId?:number;operationId?:number;operationRef?:string;mode?:'none'|'gems'|'vip'|'free'|'inventory';gemsDelta?:number;estimatedCostMicrousd?:number;estimateBasis?:string;tags?:string[];payload?:Record<string,unknown>}
export async function appendCommercialEvent(tx:PhotoSQL,e:CommercialEvent):Promise<number|null>{
 const epoch=await commercialEpoch(tx);if(!epoch)return null
 if((e.imageId!==undefined&&e.imageId<=epoch.image_floor)||(e.offerId!==undefined&&e.offerId<=epoch.offer_floor)||(e.messageId!==undefined&&e.messageId<=epoch.message_floor))throw Error('commercial_test_history_excluded')
 const tags=[...new Set(e.tags??[])].filter(t=>/^[a-z0-9_:-]{1,80}$/i.test(t)).sort().slice(0,16)
 const args=[e.key,e.userId,e.characterId,e.kind,e.photoId??null,e.imageId??null,e.offerId??null,e.messageId??null,e.operationId??null,e.operationRef??null,e.mode??'none',e.gemsDelta??0,e.estimatedCostMicrousd??null,e.estimateBasis??null,JSON.stringify(tags),JSON.stringify(e.payload??{})]
 await tx.execute({sql:`INSERT INTO commercial_events(event_key,user_id,character_id,kind,photo_id,image_id,offer_id,message_id,operation_id,operation_ref,payment_mode,gems_delta,estimated_cost_microusd,estimate_basis,tags_json,payload_json)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(event_key) DO NOTHING`,args})
 const saved=await tx.execute({sql:'SELECT * FROM commercial_events WHERE event_key=?',args:[e.key]});const row=saved.rows[0]
 if(!row||row.user_id!==e.userId||Number(row.character_id)!==e.characterId||row.kind!==e.kind||row.photo_id!==(e.photoId??null)||row.image_id!==(e.imageId??null)||row.offer_id!==(e.offerId??null)||row.payment_mode!==(e.mode??'none')||Number(row.gems_delta)!==(e.gemsDelta??0)||row.estimated_cost_microusd!==(e.estimatedCostMicrousd??null)||row.estimate_basis!==(e.estimateBasis??null))throw Error('commercial_event_conflict')
 return Number(row.id)
}
export async function newPhotoTags(tx:PhotoSQL,imageId:number,photoId:string):Promise<string[]>{
 const epoch=await assertCommercialImage(tx,imageId);if(!epoch)return []
 const tags=await tx.execute({sql:'SELECT DISTINCT t.tag FROM content_tags t JOIN photo_asset_aliases a ON a.image_id=t.photo_id WHERE a.photo_id=? AND a.image_id>? ORDER BY t.tag LIMIT 16',args:[photoId,epoch.image_floor]})
 const result=tags.rows.map(r=>String(r.tag))
 const meta=await tx.execute({sql:'SELECT metadata_json FROM photo_assets WHERE id=?',args:[photoId]})
 if(meta.rows.length){const data=JSON.parse(String(meta.rows[0].metadata_json));if(data.commercial_epoch===epoch.token){if(typeof data.scene==='string')result.push('scene:'+data.scene);if(data.outfit!==null&&data.outfit!==undefined)result.push('outfit:'+data.outfit)}}
 return result
}
/** Candidate metadata is already read under the opportunity transaction; fetch all new tags in ONE SQL statement. */
export async function batchCommercialPhotoTags(tx:PhotoSQL,rows:readonly {id:unknown;canonical_id:unknown;metadata_json:unknown}[],epoch:CommercialEpoch){
 const ids=[...new Set(rows.map(r=>String(r.canonical_id)))],tags=new Map<string,string[]>()
 for(const row of rows){if(Number(row.id)<=epoch.image_floor)throw Error('commercial_test_history_excluded');tags.set(String(row.canonical_id),[])}
 if(!ids.length)return tags
 const result=await tx.execute({sql:`SELECT DISTINCT a.photo_id,t.tag FROM content_tags t JOIN photo_asset_aliases a ON a.image_id=t.photo_id WHERE a.photo_id IN (${ids.map(()=>'?').join(',')}) AND a.image_id>?`,args:[...ids,epoch.image_floor]})
 for(const r of result.rows)tags.get(String(r.photo_id))?.push(String(r.tag))
 for(const row of rows){const data=JSON.parse(String(row.metadata_json));if(data.commercial_epoch!==epoch.token)continue;const values=tags.get(String(row.canonical_id))!;if(typeof data.scene==='string')values.push('scene:'+data.scene);if(data.outfit!==null&&data.outfit!==undefined)values.push('outfit:'+data.outfit)}
 for(const [id,values] of tags)tags.set(id,[...new Set(values)].sort())
 return tags
}
export async function acquiredCommercialPhoto(tx:PhotoSQL,input:{userId:string;characterId:number;photoId:string;imageId:number;offerId?:number;messageId?:number;operationId?:number;mode:'gems'|'vip'|'free'|'inventory';source:string;operationRef?:string}){
 if(!await commercialEpoch(tx))return
 const prior=await tx.execute({sql:"SELECT id FROM commercial_events WHERE event_key=? AND kind='acquisition_confirmed'",args:['acquired:'+input.userId+':'+input.photoId]})
 if(prior.rows.length)return
 const tags=await newPhotoTags(tx,input.imageId,input.photoId)
 await appendCommercialEvent(tx,{...input,key:'acquired:'+input.userId+':'+input.photoId,kind:'acquisition_confirmed',tags,payload:{source:input.source}})
}
export async function commercialPublication(tx:PhotoSQL,input:{userId:string;characterId:number;photoId:string;imageId:number;offerId?:number;messageId:number;operationId?:number;source:string;mode:'gems'|'vip'|'free'|'inventory';unlocked:boolean;operationRef?:string;canonicalReplay?:boolean;offerCreated?:boolean}){
 if(!await commercialEpoch(tx))return
 const base={...input,mode:input.unlocked?input.mode:'none' as const}
 await appendCommercialEvent(tx,{...base,key:'published:'+input.messageId,kind:'result_published',payload:{source:input.source,unlocked:input.unlocked}})
 if(input.offerId&&input.offerCreated)await appendCommercialEvent(tx,{...base,key:'offer:'+input.offerId,kind:'offer_created'})
 if(input.unlocked&&!input.canonicalReplay)await acquiredCommercialPhoto(tx,input)
 if(input.source==='pool'&&!input.canonicalReplay)await appendCommercialEvent(tx,{...base,key:'reuse:'+input.userId+':'+input.photoId,kind:'pool_reused'})
 if(input.source==='generated'||input.source==='inventory_operation'||input.source==='legacy_result'||input.source==='gift')await appendCommercialEvent(tx,{...base,key:'generated:'+input.imageId,kind:'generation_completed'})
}
export async function recordCommercialStandalone(db:Pick<Client,'transaction'>,e:CommercialEvent){const tx=await db.transaction('write');try{const id=await appendCommercialEvent(tx,e);await tx.commit();return id}catch(error){await tx.rollback().catch(()=>{});throw error}}
/** Financial writers call this IN their own transaction, never after commit. */
export async function commercialMoney(tx:PhotoSQL,input:{userId:string;characterId:number;ledgerId:number;delta:number;operationRef?:string;photoId?:string;imageId?:number;offerId?:number}){
 if(!await commercialEpoch(tx))return null
 if(!Number.isSafeInteger(input.ledgerId)||input.ledgerId<=0)throw Error('invalid_commercial_ledger')
 return appendCommercialEvent(tx,{...input,key:'gem-transaction:'+input.ledgerId,kind:input.delta<0?'economic_debit':'economic_refund',mode:'gems',gemsDelta:input.delta,payload:{ledger:'gem_transactions',ledger_id:input.ledgerId}})
}
/** Receipts and signal counters share one transaction. No scores/model activation or legacy import. */
export async function recoverCommercialPreferences(db:Pick<Client,'transaction'>,limit=100,scope?:{userId:string;characterId:number}){
 if(!commercialPhotosEnabled())return 0
 const tx=await db.transaction('write');try{
  const epoch=await commercialEpoch(tx);if(!epoch){await tx.rollback();return 0}
  const evidence=commercialEvidenceSQL(epoch,scope)
  const rows=await tx.execute({sql:`${evidence.sql} SELECT e.* FROM evidence e LEFT JOIN commercial_event_receipts r ON r.event_id=e.id WHERE r.event_id IS NULL ${scope?'AND e.user_id=? AND e.character_id=?':''} ORDER BY e.id LIMIT ?`,args:[...evidence.args,...(scope?[scope.userId,scope.characterId]:[]),Math.max(1,Math.min(limit,500))]})
  let applied=0
  for(const row of rows.rows){
   const receipt=await tx.execute({sql:'INSERT INTO commercial_event_receipts(event_id,processor_version) VALUES(?,1) ON CONFLICT(event_id) DO NOTHING RETURNING event_id',args:[Number(row.id)]})
   if(!receipt.rows.length)continue
   const signal=row.kind==='acquisition_confirmed'?String(row.payment_mode):row.kind==='explicit_rejection'?'explicit_rejection':row.kind==='interest_expressed'?'interest':null
   if(signal)for(const tag of [...new Set(JSON.parse(String(row.tags_json)) as string[])])await tx.execute({sql:`INSERT INTO commercial_preferences(user_id,character_id,tag,signal,sample_count) VALUES(?,?,?,?,1)
     ON CONFLICT(user_id,character_id,tag,signal) DO UPDATE SET sample_count=sample_count+1,updated_at=unixepoch()`,args:[String(row.user_id),Number(row.character_id),tag,signal]})
   applied++
  }
  await tx.commit();return applied
 }catch(error){await tx.rollback().catch(()=>{});throw error}
}
/** Shared read-only evidence boundary: no historical tests, orphan paid labels or cross-character aliases. */
export function commercialEvidenceSQL(epoch:CommercialEpoch,scope?:{userId:string;characterId?:number},now=Math.floor(Date.now()/1000)){
 const args:any[]=[epoch.image_floor,epoch.offer_floor,epoch.message_floor,now,...(scope?[scope.userId,...(scope.characterId!==undefined?[scope.characterId]:[])]:[])]
 return {args,sql:`WITH verified AS (SELECT e.* FROM commercial_events e
 JOIN user_characters c ON c.id=e.character_id AND c.telegram_id=e.user_id
 LEFT JOIN photo_assets p ON p.id=e.photo_id AND p.character_key=c.gender||'_'||c.archetype
 LEFT JOIN photo_asset_aliases a ON a.photo_id=p.id AND a.image_id=e.image_id
 WHERE (e.image_id IS NULL OR e.image_id>?) AND (e.offer_id IS NULL OR e.offer_id>?) AND (e.message_id IS NULL OR e.message_id>?) AND e.created_at<=?
 ${scope?'AND e.user_id=?'+(scope.characterId!==undefined?' AND e.character_id=?':''):''}
 AND (e.photo_id IS NULL OR (p.id IS NOT NULL AND a.image_id IS NOT NULL))
 AND (e.kind NOT IN('economic_debit','economic_refund') OR EXISTS(SELECT 1 FROM gem_transactions t WHERE t.id=json_extract(e.payload_json,'$.ledger_id') AND t.telegram_id=e.user_id AND t.amount=e.gems_delta AND e.event_key='gem-transaction:'||t.id))
 AND (e.kind<>'acquisition_confirmed' OR (
 EXISTS(SELECT 1 FROM photo_access_grants g WHERE g.user_id=e.user_id AND g.photo_id=e.photo_id)
 AND (e.payment_mode<>'gems' OR EXISTS(
 SELECT 1 FROM commercial_events d JOIN gem_transactions t ON t.id=json_extract(d.payload_json,'$.ledger_id') AND t.telegram_id=d.user_id AND t.amount=d.gems_delta AND d.event_key='gem-transaction:'||t.id
 WHERE d.kind='economic_debit' AND d.user_id=e.user_id AND d.character_id=e.character_id AND d.id<e.id AND d.created_at<=e.created_at
 AND (d.image_id IS NULL OR d.image_id>${Number(epoch.image_floor)}) AND (d.offer_id IS NULL OR d.offer_id>${Number(epoch.offer_floor)})
 AND ((e.offer_id IS NOT NULL AND d.offer_id=e.offer_id) OR d.photo_id=e.photo_id OR (e.operation_ref IS NOT NULL AND (d.event_key=e.operation_ref OR d.operation_ref=e.operation_ref))))))) ), evidence AS (SELECT e.* FROM verified e WHERE e.kind<>'acquisition_confirmed' OR NOT EXISTS(SELECT 1 FROM verified prior WHERE prior.kind='acquisition_confirmed' AND prior.user_id=e.user_id AND prior.photo_id=e.photo_id AND prior.id<e.id))`}
}
export async function commercialMetrics(tx:PhotoSQL,scope:{userId:string;characterId:number},now=Math.floor(Date.now()/1000)){
 const epoch=await commercialEpoch(tx);if(!epoch)return null
 const evidence=commercialEvidenceSQL(epoch,scope,now)
 const r=await tx.execute({sql:`${evidence.sql} SELECT
 SUM(CASE WHEN kind='economic_debit' THEN -gems_delta ELSE 0 END) AS gems_spent,
 SUM(CASE WHEN kind='economic_refund' THEN gems_delta ELSE 0 END) AS gems_refunded,
 SUM(CASE WHEN kind='acquisition_confirmed' AND payment_mode='gems' THEN 1 ELSE 0 END) AS paid_acquisitions,
 SUM(CASE WHEN kind='acquisition_confirmed' AND payment_mode='free' THEN 1 ELSE 0 END) AS free_acquisitions,
 SUM(CASE WHEN kind='acquisition_confirmed' AND payment_mode='vip' THEN 1 ELSE 0 END) AS vip_acquisitions,
 SUM(CASE WHEN kind='acquisition_confirmed' AND payment_mode='inventory' THEN 1 ELSE 0 END) AS inventory_acquisitions,
 SUM(CASE WHEN kind='offer_shown' THEN 1 ELSE 0 END) AS offers_shown,
 SUM(CASE WHEN kind='pool_reused' THEN 1 ELSE 0 END) AS pool_reuses,
 SUM(CASE WHEN kind='generation_completed' THEN 1 ELSE 0 END) AS new_generations,
 SUM(CASE WHEN kind='explicit_rejection' THEN 1 ELSE 0 END) AS rejections,
 SUM(CASE WHEN kind='reminder_shown' THEN 1 ELSE 0 END) AS reminders_shown,
 SUM(estimated_cost_microusd) AS estimated_generation_cost_microusd,
 SUM(CASE WHEN kind='generation_completed' AND estimated_cost_microusd IS NULL THEN 1 ELSE 0 END) AS generations_without_estimate
 FROM evidence WHERE user_id=? AND character_id=?`,args:[...evidence.args,scope.userId,scope.characterId]})
 const funnel=await tx.execute({sql:`${evidence.sql} SELECT COUNT(DISTINCT a.offer_id) AS n FROM evidence a WHERE a.user_id=? AND a.character_id=? AND a.kind='acquisition_confirmed' AND a.payment_mode='gems'
 AND EXISTS(SELECT 1 FROM evidence s WHERE s.kind='offer_shown' AND s.user_id=a.user_id AND s.character_id=a.character_id AND s.offer_id=a.offer_id AND s.id<a.id AND s.created_at<=a.created_at)`,args:[...evidence.args,scope.userId,scope.characterId]})
 const purchases=await tx.execute({sql:`${evidence.sql} SELECT created_at FROM evidence WHERE user_id=? AND character_id=? AND kind='acquisition_confirmed' AND payment_mode='gems' ORDER BY created_at,id`,args:[...evidence.args,scope.userId,scope.characterId]})
 const times=purchases.rows.map(x=>Number(x.created_at)),first=times[0]
 const totals=Object.fromEntries(Object.entries(r.rows[0]).map(([key,value])=>[key,key==='estimated_generation_cost_microusd'?value:Number(value??0)]))
 return {...totals,gems_net:Number(totals.gems_spent)-Number(totals.gems_refunded),converted_shown_offers:Number(funnel.rows[0].n),conversion:Number(r.rows[0].offers_shown)>0?Number(funnel.rows[0].n)/Number(r.rows[0].offers_shown):null,
  recurrence7:first!==undefined&&now-first>=7*86400?times.some((x,i)=>i>0&&x-first<=7*86400):null,
  recurrence30:first!==undefined&&now-first>=30*86400?times.some((x,i)=>i>0&&x-first<=30*86400):null,
  cash_revenue:null,estimated_profit:null}
}
export const commercialNonce=()=>randomUUID()
export async function changeCommercialGems(db:Pick<Client,'transaction'>,input:{userId:string;characterId:number;delta:number;operationRef?:string},record:(tx:PhotoSQL)=>Promise<unknown>){
 const tx=await db.transaction('write');try{
  if(!await commercialEpoch(tx))throw Error('commercial_epoch_required')
  const r=await tx.execute({sql:'UPDATE users SET purchased_gems=purchased_gems+?,gems=gems+? WHERE telegram_id=? AND (? >= 0 OR purchased_gems>=?) RETURNING purchased_gems,gems',args:[input.delta,input.delta,input.userId,input.delta,-input.delta]})
  if(!r.rows.length){await tx.rollback();return null}
  const ledger=await record(tx) as {lastInsertRowid?:number|bigint}
  await commercialMoney(tx,{...input,ledgerId:Number(ledger.lastInsertRowid)})
  await tx.commit();return {...r.rows[0],commercialRef:'gem-transaction:'+String(ledger.lastInsertRowid)}
 }catch(error){await tx.rollback().catch(()=>{});throw error}
}
/** Recommendation only; never infer savings from failed image history or change economic state. */
export async function commercialVipRecommendationSpend(tx:PhotoSQL,userId:string){
 const epoch=await commercialEpoch(tx);if(!epoch)return null
 const evidence=commercialEvidenceSQL(epoch,{userId})
 const r=await tx.execute({sql:`${evidence.sql} SELECT COALESCE(SUM(-t.amount),0) AS total FROM gem_transactions t
 WHERE t.telegram_id=? AND t.amount<0 AND t.created_at>=datetime('now','-7 days')
 AND (t.transaction_type NOT IN('image','unlock_photo') OR EXISTS(SELECT 1 FROM evidence d
 WHERE d.kind='economic_debit' AND d.user_id=t.telegram_id AND d.event_key='gem-transaction:'||t.id
 AND EXISTS(SELECT 1 FROM evidence a WHERE a.kind='acquisition_confirmed' AND a.payment_mode='gems' AND a.user_id=d.user_id AND a.character_id=d.character_id AND a.id>d.id
 AND ((a.offer_id IS NOT NULL AND a.offer_id=d.offer_id) OR a.photo_id=d.photo_id OR a.operation_ref=d.event_key OR (a.operation_ref IS NOT NULL AND a.operation_ref=d.operation_ref)))))`,args:[...evidence.args,userId]})
 const total=Number(r.rows[0].total);if(!Number.isSafeInteger(total)||total<0)throw Error('commercial_spending_inconsistent')
 return total
}

export type PhotoPoolTicket={epochToken:string;generationId:string;previewId:string}
export async function readPhotoPool(tx:PhotoSQL):Promise<{installed:boolean;epoch:null|{token:string;asset_floor:number;image_floor:number}}>{
 const tables=await tx.execute({sql:"SELECT name FROM sqlite_schema WHERE type='table' AND name IN ('photo_pool_epochs','photo_pool_members')",args:[]})
 if(!tables.rows.length)return {installed:false,epoch:null}
 if(tables.rows.length!==2)throw Error('photo_pool_schema_incomplete')
 await tx.execute({sql:'SELECT photo_id,epoch_token,generation_id,original_key,preview_key,storage_namespace,content_sha256,provenance FROM photo_pool_members LIMIT 0',args:[]})
 const rows=await tx.execute({sql:'SELECT token,asset_floor,image_floor FROM photo_pool_epochs WHERE id=1 AND version=16',args:[]})
 if(rows.rows.length>1)throw Error('photo_pool_schema_incomplete')
 if(rows.rows.length&&(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(String(rows.rows[0].token))||!Number.isSafeInteger(Number(rows.rows[0].asset_floor))||Number(rows.rows[0].asset_floor)<0||!Number.isSafeInteger(Number(rows.rows[0].image_floor))||Number(rows.rows[0].image_floor)<0))throw Error('photo_pool_schema_incomplete')
 return {installed:true,epoch:rows.rows[0] as any??null}
}
/** Writer preflight ONLY, before provider/consumption. Readers never activate/reset the pool. */
export async function beginPhotoPoolGeneration(db:Pick<Client,'transaction'>):Promise<PhotoPoolTicket>{
 if(!commercialPhotoPoolEnabled()||!await commercialPhotoStorageReady())throw Error('commercial_photo_pool_disabled')
 const tx=await db.transaction('write');try{
  const state=await readPhotoPool(tx);if(!state.installed)throw Error('photo_pool_schema_unavailable')
  if(!await commercialEpoch(tx))throw Error('commercial_epoch_required')
  const prerequisite=await tx.execute({sql:'SELECT version FROM commercial_opportunity_schema WHERE version=15',args:[]});if(!prerequisite.rows.length)throw Error('commercial_opportunities_unavailable')
  if(!commercialPhotoPoolEnabled())throw Error('commercial_photo_pool_disabled')
  await tx.execute({sql:'INSERT OR IGNORE INTO photo_pool_epochs(id,version,token,asset_floor,image_floor) SELECT 1,16,?,COALESCE((SELECT MAX(rowid) FROM photo_assets),0),COALESCE((SELECT MAX(id) FROM generated_images),0)',args:[randomUUID()]})
  const active=await readPhotoPool(tx);if(!active.epoch)throw Error('photo_pool_schema_incomplete')
  await tx.commit();return {epochToken:active.epoch.token,generationId:randomUUID(),previewId:randomUUID()}
 }catch(error){await tx.rollback().catch(()=>{});throw error}
}
