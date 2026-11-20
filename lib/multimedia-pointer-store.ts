type Store=Pick<Storage,'getItem'|'setItem'|'removeItem'>
const pending=/^(?:s32:pending-image:|a33:pending-audio:)/
// New persistent records contain technical pointers only. Existing private session data is never copied.
export function multimediaPointerStore(local:Store,session:Store):Store {
 const minimal=(key:string,text:string)=>{
  const p=JSON.parse(text)
  if(pending.test(key)){
   if(typeof p.requestId!=='string'||!Number.isSafeInteger(p.body?.character_id))throw Error('invalid_media_pointer')
   return JSON.stringify({version:1,requestId:p.requestId,body:{character_id:p.body.character_id,
    ...(typeof p.body.commercial_opportunity_id==='string'?{commercial_opportunity_id:p.body.commercial_opportunity_id}:{})}})
  }
  if(key.startsWith('a33:last-audio:')){
   if(typeof p.legacy_request_id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(p.legacy_request_id))return JSON.stringify({legacy_request_id:p.legacy_request_id})
   if(!Number.isSafeInteger(p.message_id)||typeof p.audio_url!=='string'||!/^\/api\/audio-operations\/content\?(?:operation_id|message_id)=[1-9][0-9]*$/.test(p.audio_url))throw Error('legacy_audio_session_only')
   return JSON.stringify({message_id:p.message_id,audio_url:p.audio_url})
  }
  throw Error('unexpected_media_storage_key')
 }
 return {
  getItem(key){
   const durable=local.getItem(key)
   if(durable!==null){const clean=minimal(key,durable);if(clean!==durable)local.setItem(key,clean);return clean}
   const old=session.getItem(key)
   if(old===null)return null
   try{const clean=minimal(key,old);local.setItem(key,clean);session.removeItem(key);return clean}
   catch(error){if(key.startsWith('a33:last-audio:'))return old;throw error}
  },
  setItem(key,text){local.setItem(key,minimal(key,text));session.removeItem(key)},
  removeItem(key){local.removeItem(key);session.removeItem(key)}
 }
}
