import {commercialEpoch,commercialEvidenceSQL} from './commercial-events'
import {mediaSchema,mediaOne,mediaOwner,commercialState,mediaEvent,type MediaDB} from './commercial-media'
export async function observePhotoProjection(db:MediaDB,user:string,input:{kind:string;messageId?:number;offerId?:number;opportunityId?:string}){
 const tx=await db.transaction('write');try{
 if(!await mediaSchema(tx)){await tx.rollback();return}
 let opportunity=await mediaOne(tx,'SELECT * FROM commercial_opportunities WHERE user_id=? AND (id=? OR message_id=?)',[user,input.opportunityId??'',input.messageId??0])
 const event=await mediaOne(tx,"SELECT * FROM commercial_events WHERE user_id=? AND ((offer_id=? AND kind=?) OR (message_id=? AND kind=?) OR (operation_ref=? AND kind='explicit_rejection')) ORDER BY id DESC LIMIT 1",[user,input.offerId??0,input.kind,input.messageId??0,input.kind,'opportunity:'+(input.opportunityId??'')])
 if(!opportunity&&event?.photo_id)opportunity=await mediaOne(tx,"SELECT * FROM commercial_opportunities WHERE user_id=? AND character_id=? AND status='published' AND (json_extract(context_json,'$.photoId')=? OR json_extract(result_json,'$.offer_id')=? OR json_extract(result_json,'$.message_id')=?) ORDER BY created_at DESC LIMIT 1",[user,event.character_id,event.photo_id,event.offer_id??0,event.message_id??0])
 const character=Number(opportunity?.character_id??event?.character_id)
 if(!Number.isSafeInteger(character)||character<1){await tx.rollback();return}
 await mediaOwner(tx,user,character)
 const state=await commercialState(tx,user,character);if(!state.enabled){await tx.rollback();return}
 const kind:Record<string,string>={opportunity_shown:'presented',offer_shown:'presented',preview_shown:'opened',delivery_confirmed:'delivered',explicit_rejection:'rejected',interest_expressed:'interest'}
 if(kind[input.kind]&&event)await mediaEvent(tx,{user,character,media:'photo',reference:opportunity?.id??String(event.photo_id??'offer:'+input.offerId),kind:kind[input.kind],key:'photo-projection:'+event.id,source:'client',message:input.messageId??(Number(event.message_id)||undefined)})
 const epoch=await commercialEpoch(tx)
 if(epoch&&input.kind==='delivery_confirmed'){
  const q=commercialEvidenceSQL(epoch,{userId:user,characterId:character})
  const evidence=(await tx.execute({sql:q.sql+" SELECT * FROM evidence WHERE kind='acquisition_confirmed' ORDER BY id DESC LIMIT 5",args:q.args})).rows
  for(const e of evidence){
   if(Number(e.id)<=(state.state.barriers?.photoEvent??0))continue
   const publication=await mediaOne(tx,"SELECT message_id FROM commercial_events WHERE user_id=? AND character_id=? AND photo_id=? AND kind='result_published' ORDER BY id DESC LIMIT 1",[user,character,e.photo_id])
   if(!publication)continue
   const origin=await mediaOne(tx,"SELECT id FROM commercial_opportunities WHERE user_id=? AND character_id=? AND status='published' AND (json_extract(context_json,'$.photoId')=? OR json_extract(result_json,'$.offer_id')=? OR json_extract(result_json,'$.message_id')=?) ORDER BY created_at DESC LIMIT 1",[user,character,e.photo_id,e.offer_id??0,publication.message_id])
   for(const k of ['acquired','published'])await mediaEvent(tx,{user,character,media:'photo',reference:origin?.id??String(e.photo_id),kind:k,key:'photo-'+k+':'+e.id,source:'server',message:Number(publication.message_id),payload:{funding:e.payment_mode,scene:(JSON.parse(e.tags_json) as string[]).find(t=>/^scene:(garden|bedroom|bathroom|sunset_beach|kitchen_intimacy|post_workout)$/.test(t))?.slice(6)??null},now:Number(e.created_at)})
  }
 }
 await tx.commit()
 }catch(e){await tx.rollback().catch(()=>{});throw e}finally{tx.close?.()}
}
