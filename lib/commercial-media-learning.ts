import {COMMERCIAL_POLICY as P,commercialTag,type MediaKind} from './commercial-policy'
import {commercialState,mediaSchema,mediaOwner,mediaOne,mutateCommercial,type MediaDB} from './commercial-media'
export async function mediaAffinity(tx:any,user:string,character:number,media:MediaKind,scene:string|null,now=Math.floor(Date.now()/1000)){
 const r=await commercialState(tx,user,character),tags=['medium:'+media,...(scene?['scene:'+scene]:[])]
 if(!r.enabled||r.state.blocked.includes(media))return {veto:true,explicit:false,score:0,samples:0,occasions:0}
 const explicit=r.state.preferences.filter(p=>tags.includes(p.tag)&&p.at>now-P.explicitDays*P.day)
 if(explicit.some(p=>p.choice==='avoid'))return {veto:true,explicit:true,score:0,samples:0,occasions:0}
 const e=await mediaOne(tx,`SELECT count(DISTINCT reference) n,count(DISTINCT date(created_at,'unixepoch')) occasions FROM commercial_media_events WHERE user_id=? AND character_id=? AND media=? AND id>? AND created_at>? AND kind='acquired' AND source='server' AND (? IS NULL OR json_extract(payload_json,'$.scene')=?) AND (json_extract(payload_json,'$.funding')<>'free' OR json_extract(payload_json,'$.funding') IS NULL)`,[user,character,media,r.floor,now-P.learningDays*P.day,scene,scene])
 const supported=Number(e.n)>=P.minContents&&Number(e.occasions)>=P.minOccasions
 return {veto:false,explicit:explicit.some(p=>p.choice==='prefer'),score:explicit.some(p=>p.choice==='prefer')?1:supported?Number(e.n)/(Number(e.n)+8):0,samples:Number(e.n),occasions:Number(e.occasions)}
}
export async function applyMediaDeclaration(db:MediaDB,user:string,character:number,source:number,text:string){
 const n=text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase()
 const match=/^(prefiero|me gustan mas|me gustan|i prefer|i like|no quiero|no me gustan|do not offer|don't offer|quiero volver a recibir|resume) (?:las |los )?(fotos|fotografias|photos|pictures|audios|audio|voice messages)(?: (?:que|to|over) (?:las |los )?(?:fotos|fotografias|photos|pictures|audios|audio|voice messages))?[.!]?$/.exec(n)
 if(!match)return false
 if(!await mediaSchema(db))return false
 await mediaOwner(db,user,character)
 const row=await mediaOne(db,"SELECT h.content FROM conversation_history h JOIN chat_operations o ON o.user_message_id=h.id AND o.user_id=h.telegram_id AND o.character_id=h.character_id WHERE h.id=? AND h.telegram_id=? AND h.character_id=? AND h.role='user' AND o.status='published'",[source,user,character])
 if(row?.content!==text)throw Error('commercial_source_invalid')
 const r=await commercialState(db,user,character),media:MediaKind=/audio|voice/.test(match[2])?'audio':'photo',type=/no quiero|do not|don't/.test(match[1])?'block':/volver|resume/.test(match[1])?'resume':/no me/.test(match[1])?'avoid':'prefer'
 if(type==='block'&&r.state.blocked.includes(media)||type==='resume'&&!r.state.blocked.includes(media)||['prefer','avoid'].includes(type)&&r.state.preferences.some(p=>p.tag==='medium:'+media&&p.choice===type))return false
 await mutateCommercial(db,user,character,r.revision,{type:type as any,media,tag:'medium:'+media});return true
}
