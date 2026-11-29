import {WARDROBE_POLICY} from './visual-wardrobe-policy'
import {poolWardrobeSchema} from './pool-wardrobe-schema'
import {validPoolMatch,poolMatchCompatible,poolMatchDiversity,poolEquivalence,type PoolMatchDescriptor} from './photo-pool-matching'
import { isOfficialCharacter } from '@/lib/character-catalog'
import { commercialPhotosEnabled,commercialPhotoPoolEnabled,commercialPhotoStorageReady } from '@/lib/commercial-events'
import type { Client } from '@libsql/client'
import { commercialEpoch,commercialMoney,commercialPublication,readPhotoPool } from '@/lib/commercial-events'
import { resolveCanonicalPhoto,assertPhotoCharacter,hasPhotoRight,grantPhotoRight,photoDeliveryReference,assertPhotoOfferEligibility,type PhotoSQL } from '@/lib/photo-rights'
export type ExistingPhotoInput={userId:string;characterId:number;imageId:number;characterName:string;direct:boolean;
  price:number;level:number;isVip:boolean;source:'pool'|'r2_static';tagKey:string;imageIndex:number|null;
  consumeVipQuota:(tx:PhotoSQL)=>Promise<boolean>;recordDebit:(tx:PhotoSQL)=>Promise<unknown>;recordGeneration:(tx:PhotoSQL)=>Promise<unknown>;poolSelection?:Parameters<typeof listReusablePhotos>[1];beforeDelivery?:(tx:PhotoSQL)=>Promise<void>;onPublication?:(tx:PhotoSQL,result:any)=>Promise<void>}
/** Selection may race with another buyer. Right check, debit, right and publication share this write lock. */
export async function deliverExistingPhoto(db:Pick<Client,'transaction'>,input:ExistingPhotoInput){
  const tx=await db.transaction('write')
  try{
    await input.beforeDelivery?.(tx)
    const photo=await resolveCanonicalPhoto(tx,input.imageId)
    await assertPhotoCharacter(tx,input.userId,input.characterId,photo)
    const owned=await hasPhotoRight(tx,input.userId,photo)
    if(!owned){const owner=(await tx.execute({sql:'SELECT gender,archetype FROM user_characters WHERE id=? AND telegram_id=?',args:[input.characterId,input.userId]})).rows[0]
      if(!owner||!isOfficialCharacter(owner.gender,owner.archetype))throw Error('character_archived')}
    // Previously acquired content never depends on the new-sale activation gate.
    if(!owned&&(!commercialPhotosEnabled()||!await commercialPhotoStorageReady()))throw Error('commercial_photo_services_unavailable')
    if(!owned&&input.source==='pool'&&!commercialPhotoPoolEnabled())throw Error('commercial_photo_pool_disabled')
    const image=await tx.execute({sql:'SELECT status FROM generated_images WHERE id=?',args:[input.imageId]})
    if(!owned && input.source==='pool' && (photo.category!=='reusable'||image.rows[0]?.status!=='active'))throw Error('photo_not_reusable')
    if(!owned&&input.source==='pool'){
      if(!input.poolSelection)throw Error('photo_pool_context_required')
      const current=(await tx.execute({sql:'SELECT equipped_outfit FROM user_characters WHERE id=? AND telegram_id=?',args:[input.characterId,input.userId]})).rows[0]
      if(!current||(current.equipped_outfit??null)!==(input.poolSelection.outfit??null))throw Error('photo_pool_context_changed')
      const candidates=await listReusablePhotos(tx,{...input.poolSelection,userId:input.userId,includeOwned:true})
      if(!candidates.some(row=>Number(row.id)===input.imageId&&String(row.canonical_id)===photo.id))throw Error('photo_pool_context_changed')
    }
    if(!owned)await assertPhotoOfferEligibility(tx,input.userId,input.imageId,photo)
    const existing=!input.direct?await tx.execute({sql:`SELECT o.id,o.price_gems,o.state FROM photo_offers o JOIN photo_asset_aliases a ON a.image_id=o.image_id
      WHERE o.user_id=? AND o.character_id=? AND a.photo_id=? ORDER BY o.id LIMIT 1`,args:[input.userId,input.characterId,photo.id]}):{rows:[]}
    const stored=existing.rows[0],agreedPrice=stored?Number(stored.price_gems):input.price
    if(!owned&&stored&&(stored.price_gems===null||stored.price_gems===undefined||!['number','bigint'].includes(typeof stored.price_gems)||!Number.isSafeInteger(agreedPrice)||agreedPrice<0))throw Error('invalid_offer_price')
    if(!owned&&stored?.state==='unlocked')throw Error('photo_delivery_requires_reconciliation')
    const count=await tx.execute({sql:'SELECT COUNT(*) AS c FROM image_generations WHERE telegram_id=? AND character_id=?',args:[input.userId,input.characterId]})
    if(!owned&&(!Number.isSafeInteger(input.price)||input.price<0))throw Error('invalid_offer_price')
    let free=owned||Number(count.rows[0]?.c??0)===0||(!input.direct&&agreedPrice===0),vip=false,charged=false
    if(!owned){
      if(input.isVip&&!free&&!input.direct)vip=await input.consumeVipQuota(tx)
      if(input.direct&&!free){
        const debit=await tx.execute({sql:'UPDATE users SET purchased_gems=purchased_gems-?,gems=gems-? WHERE telegram_id=? AND purchased_gems>=? RETURNING gems,purchased_gems',args:[input.price,input.price,input.userId,input.price]})
        if(!debit.rows.length)throw Error('insufficient_gems')
        charged=true;const ledger=await input.recordDebit(tx) as {lastInsertRowid?:number|bigint}
        if(await commercialEpoch(tx))await commercialMoney(tx,{userId:input.userId,characterId:input.characterId,ledgerId:Number(ledger.lastInsertRowid),delta:-input.price,photoId:photo.id,imageId:input.imageId})
      }else if(!input.direct&&!free&&!vip){
        const balance=await tx.execute({sql:'SELECT purchased_gems FROM users WHERE telegram_id=?',args:[input.userId]})
        if(Number(balance.rows[0]?.purchased_gems??0)<agreedPrice)throw Error('insufficient_gems')
      }
    }
    const locked=!owned&&!input.direct&&!free&&!vip
    const {offerId,price,offerCreated,original,preview,messageId}=await publishExistingPhotoRows(tx,input,photo,locked,stored)
    if(!locked)await grantPhotoRight(tx,input.userId,photo,owned?'canonical_replay':charged?'direct_gems':vip?'vip_delivery':'free_delivery','message:'+messageId)
    await commercialPublication(tx,{userId:input.userId,characterId:input.characterId,photoId:photo.id,imageId:input.imageId,offerId:offerId??undefined,messageId,
      source:input.source,mode:owned?'free':charged?'gems':vip?'vip':'free',unlocked:!locked,canonicalReplay:owned,offerCreated})
    if(!owned)await input.recordGeneration(tx)
    const balance=await tx.execute({sql:'SELECT gems,purchased_gems FROM users WHERE telegram_id=?',args:[input.userId]})
    const result={is_locked:locked,offer_id:locked?offerId:null,offer_price_gems:locked?price:undefined,
      image_url:locked?undefined:original,blur_url:locked?preview:undefined,message_id:messageId,
      remaining_gems:Number(balance.rows[0]?.gems??0),remaining_purchased_gems:Number(balance.rows[0]?.purchased_gems??0),
      free, vip_quota:vip,cost:charged?input.price:0,canonical_replay:owned,source:input.source,
      image_index:input.imageIndex,level:input.level,photo_token_used:false}
    await input.onPublication?.(tx,result)
    await tx.commit()
    return result
  }catch(e){await tx.rollback().catch(()=>{});throw e}
}
/** Static identity is known before charging. Never copy or download the original. */
export async function ensureStaticPhoto(db:Pick<Client,'transaction'>,input:{gender:string;archetype:string;index:number;level:number;userId:string}){
  const tx=await db.transaction('write')
  try{
    if((await readPhotoPool(tx)).installed)throw Error('historical_pool_import_disabled')
    const key=`${input.gender}_${input.archetype}_${input.index}.jpg?v=8`
    const found=await tx.execute({sql:'SELECT id FROM generated_images WHERE r2_key=? AND gender=? AND archetype=? ORDER BY id LIMIT 1',args:[key,input.gender,input.archetype]})
    let id=Number(found.rows[0]?.id)
    if(!id){
      const row=await tx.execute({sql:`INSERT INTO generated_images(tag_key,archetype,gender,mood,level_bucket,r2_key,blur_r2_key,character_key,max_level,status,r2_url,prompt_used,first_user_id)
        VALUES(?,?,?,'static',?,?,?,?,?,'active',?,'static_r2',?) RETURNING id`,
        args:[`r2_${input.archetype}_${input.gender}_${input.index}_${input.level}`,input.archetype,input.gender,input.level<=3?'sfw':'nsfw',key,key,input.archetype+'_'+input.gender,input.level,
          process.env.NEXT_PUBLIC_R2_PUBLIC_URL?.replace(/\/$/,'')+'/'+key,input.userId]})
      id=Number(row.rows[0].id)
    }
    await resolveCanonicalPhoto(tx,id)
    await tx.commit();return {id}
  }catch(e){await tx.rollback().catch(()=>{});throw e}
}
/** Only evidenced reusable catalog entries. Unknown legacy content is not silently made shareable. */
export async function listReusablePhotos(db:PhotoSQL,input:{scene?:string|null;faceLevel?:number;excludePending?:boolean;excludeOpportunityId?:string;match?:PoolMatchDescriptor;tagKey?:string;userId:string;characterKey:string;level:number;turbo:boolean;privateMode:boolean;outfit?:string|number|null;includeOwned?:boolean;excludeExpiredOffers?:boolean}){
 if(!commercialPhotoPoolEnabled())return []
  const namespace=input.privateMode?process.env.PHOTO_R2_ACCOUNT_ID+'/'+process.env.PHOTO_R2_BUCKET_NAME:'legacy-public:'+process.env.NEXT_PUBLIC_R2_PUBLIC_URL?.replace(/\/$/,'')
  const epoch=await commercialEpoch(db)
  const pool=await readPhotoPool(db)
  if((pool.installed&&!pool.epoch)||(input.privateMode&&!pool.epoch)||(pool.epoch&&!input.privateMode))return []
  const membership=pool.epoch?` AND gi.id>${Number(pool.epoch.image_floor)} AND p.rowid>${Number(pool.epoch.asset_floor)} AND EXISTS(SELECT 1 FROM photo_pool_members pm WHERE pm.photo_id=p.id AND pm.epoch_token=? AND pm.original_key=p.original_key AND pm.preview_key=p.preview_key AND pm.storage_namespace=p.storage_namespace AND pm.content_sha256=p.content_sha256 AND pm.provenance='server_generation') AND gi.r2_key=p.original_key AND gi.blur_r2_key=p.preview_key` : ''
  let flexible=false
  if(input.match&&validPoolMatch(input.match)&&!input.match.private)try{flexible=await poolWardrobeSchema(db)}catch{/* Exact historical lookup stays available. */}
  const hard=flexible?input.match!.hard:[]
  const soft=flexible?Object.keys(input.match!.fields).filter(k=>!hard.includes(k)):[]
  const similarity=soft.map(k=>"(json_extract(mi.descriptor_json,'$.fields."+k+"')=?)").join('+')||'0'
  const constraints=hard.map(k=>" AND json_extract(mi.descriptor_json,'$.fields."+k+"')=?").join('')
  const result=await db.execute({sql:`SELECT gi.*,p.id AS canonical_id,p.metadata_json FROM generated_images gi JOIN photo_asset_aliases a ON a.image_id=gi.id JOIN photo_assets p ON p.id=a.photo_id ${flexible?'JOIN photo_pool_match_index mi ON mi.photo_id=p.id':''}
    WHERE ${flexible?'1=1':'(? IS NULL OR gi.tag_key=?)'}${membership} AND gi.status='active' AND gi.id>${epoch?Number(epoch.image_floor):0} AND p.category='reusable' AND p.character_key=?
      AND p.storage_access=? AND p.storage_namespace=? AND gi.max_level ${input.turbo?'=':'<='} ?
      AND json_extract(p.metadata_json,'$.outfit') IS ?
      AND ${input.turbo&&!flexible?"json_extract(p.metadata_json,'$.poolKey')=?":'1=1'}
      AND gi.gender||'_'||gi.archetype=p.character_key
      AND (?=1 OR ((gi.first_user_id IS NULL OR gi.first_user_id<>?)
      AND NOT EXISTS(SELECT 1 FROM photo_access_grants g WHERE g.user_id=? AND g.photo_id=p.id)
      AND NOT EXISTS(SELECT 1 FROM photo_offers o JOIN photo_asset_aliases b ON b.image_id=o.image_id WHERE o.user_id=? AND b.photo_id=p.id AND o.state IN ('locked','unlocked'))))
    ${input.excludeExpiredOffers?`AND NOT EXISTS(SELECT 1 FROM photo_offers o JOIN photo_asset_aliases b ON b.image_id=o.image_id WHERE o.user_id=? AND b.photo_id=p.id AND (o.state IS NULL OR o.state NOT IN('locked','unlocked') OR (o.state='locked' AND (typeof(o.created_at)!='integer' OR o.created_at IS NULL OR o.created_at<=0 OR o.created_at>unixepoch() OR o.created_at<unixepoch()-86400))))`:''}
    ${input.scene?"AND json_extract(p.metadata_json,'$.scene')=?":''}
    ${input.faceLevel!==undefined?"AND json_extract(p.metadata_json,'$.faceLevel')=?":''}
    ${input.excludePending?`AND NOT EXISTS(SELECT 1 FROM photo_offers old JOIN photo_asset_aliases oa ON oa.image_id=old.image_id WHERE old.user_id=? AND oa.photo_id=p.id)
    AND NOT EXISTS(SELECT 1 FROM commercial_opportunities co JOIN photo_asset_aliases ca ON ca.image_id=co.image_id WHERE co.user_id=? AND ca.photo_id=p.id AND co.id IS NOT ? AND ((co.status IN('ready','started') AND (co.status='started' OR co.expires_at>unixepoch())) OR EXISTS(SELECT 1 FROM commercial_events rejected WHERE rejected.user_id=co.user_id AND rejected.character_id=co.character_id AND rejected.kind='explicit_rejection' AND rejected.operation_ref='opportunity:'||co.id)))`:''}
    ${flexible?"AND mi.descriptor_json=json_extract(p.metadata_json,'$.poolMatch') AND mi.character_key=? AND mi.contract_hash=? AND mi.level=? AND mi.face_level=? AND mi.outfit_key IS ?"+constraints:''}
    ORDER BY ${flexible?similarity+' DESC,':''} gi.times_used ASC,gi.created_at ASC,gi.id ASC LIMIT 100`,
    args:[...(flexible?[]:[input.tagKey??null,input.tagKey??null]),...(pool.epoch?[pool.epoch.token]:[]),input.characterKey,input.privateMode?'private':'public_legacy',namespace,input.level,input.outfit??null,...(input.turbo&&!flexible?[input.tagKey??null]:[]),input.includeOwned?1:0,input.userId,input.userId,input.userId,...(input.excludeExpiredOffers?[input.userId]:[]),...(input.scene?[input.scene]:[]),...(input.faceLevel!==undefined?[input.faceLevel]:[]),...(input.excludePending?[input.userId,input.userId,input.excludeOpportunityId??null]:[]),...(flexible?[input.match!.character,input.match!.contract,input.match!.level,input.match!.face,input.match!.outfit,...hard.map(k=>input.match!.fields[k]),...soft.map(k=>input.match!.fields[k])]:[])]})
  if(!flexible)return result.rows
  const candidates=result.rows.filter(row=>{try{return poolMatchCompatible(input.match!,JSON.parse(String(row.metadata_json)).poolMatch)}catch{return false}})
  if(candidates.length<2)return candidates
  // Bounded per-user novelty/diversity; grants remain authority, never this projection.
  const recent=await db.execute({sql:`SELECT mi.descriptor_json FROM photo_access_grants g JOIN photo_pool_match_index mi ON mi.photo_id=g.photo_id WHERE g.user_id=? AND mi.character_key=? AND mi.contract_hash=? ORDER BY g.rowid DESC LIMIT ?`,args:[input.userId,input.characterKey,input.match!.contract,WARDROBE_POLICY.recentPhotos]})
  const prior=recent.rows.flatMap(r=>{try{const d=JSON.parse(String(r.descriptor_json));return validPoolMatch(d)?[d]:[]}catch{return []}})
  const score=(row:any)=>{const d=JSON.parse(String(row.metadata_json)).poolMatch as PoolMatchDescriptor
   return [soft.filter(k=>d.fields[k]===input.match!.fields[k]).length,prior.some(p=>poolEquivalence(p)===poolEquivalence(d))?1:0,poolMatchDiversity(d,prior)]
  }
  return candidates.sort((a,b)=>{const x=score(a),y=score(b);return y[0]-x[0]||x[1]-y[1]||x[2]-y[2]||Number(a.times_used)-Number(b.times_used)||Number(a.id)-Number(b.id)})
}
export async function findReusablePhoto(db:Parameters<typeof listReusablePhotos>[0],input:Parameters<typeof listReusablePhotos>[1]){return (await listReusablePhotos(db,input))[0]??null}

/** Shared row publication only: caller owns debit, grants and operation transition. */
export async function publishExistingPhotoRows(tx:PhotoSQL,input:Pick<ExistingPhotoInput,'userId'|'characterId'|'imageId'|'characterName'|'direct'|'price'|'source'|'level'>,photo:Parameters<typeof photoDeliveryReference>[0],locked:boolean,stored?:any){
 const existing={rows:stored?[stored]:[]}
    let offerId:number|null=null,price=input.price,offerCreated=false
    if(!input.direct){

      if(existing.rows.length){offerId=Number(existing.rows[0].id);price=Number(existing.rows[0].price_gems)}
      else{
        const created=await tx.execute({sql:"INSERT INTO photo_offers(user_id,image_id,character_id,price_gems,source) VALUES(?,?,?,?,?) RETURNING id",args:[input.userId,input.imageId,input.characterId,locked?input.price:0,input.source]})
        offerCreated=true;offerId=Number(created.rows[0].id);price=locked?input.price:0
      }
      if(!locked)await tx.execute({sql:"UPDATE photo_offers SET state='unlocked',unlocked_at=COALESCE(unlocked_at,unixepoch()) WHERE id=?",args:[offerId]})
      await tx.execute({sql:'INSERT OR IGNORE INTO photo_offer_details(offer_id,photo_id,context_json) VALUES(?,?,?)',args:[offerId,photo.id,JSON.stringify({source:input.source,level:input.level})]})
    }
    const original=photoDeliveryReference(photo),preview=photoDeliveryReference(photo,'preview')
    const content=`*${input.characterName} te envía una foto*\n\n![Selfie](${locked?'locked:'+offerId+'@'+preview:original})`
    const message=await tx.execute({sql:"INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES(?,?,'assistant',?) RETURNING id",args:[input.userId,input.characterId,content]})
    const messageId=Number(message.rows[0].id)

 return {offerId,price,offerCreated,original,preview,messageId,locked}
}
