import {mediaSchema,commercialState} from './commercial-media'
import {preference,resolveContentPolicy} from './content-policy'
import {immersivePhotoIntent} from './commercial-signals'
// Owner-authorized activation in the isolated final-test copy only.
import {COMMERCIAL_INTELLIGENCE_ENABLED} from './commercial-flags'
export {COMMERCIAL_INTELLIGENCE_ENABLED} from './commercial-flags'
export type ContextState={v:1;pace:{value:'usual'|'sfw'|'gentle';source:number};preferences:Array<{tag:string;choice:'prefer'|'avoid';source:number}>;control_source:number}
export const emptyContext=():ContextState=>({v:1,pace:{value:'usual',source:0},preferences:[],control_source:0})
type SQL={execute:(q:any)=>Promise<any>}
const one=async(tx:SQL,sql:string,args:any[]=[])=> (await tx.execute({sql,args})).rows[0]
const id=(v:unknown)=>Number.isSafeInteger(v)&&Number(v)>=0
export function validContext(x:any):x is ContextState{return !!x&&Object.keys(x).every(k=>['v','pace','preferences','control_source'].includes(k))&&x.v===1&&x.pace&&Object.keys(x.pace).every(k=>['value','source'].includes(k))&&['usual','sfw','gentle'].includes(x.pace.value)&&id(x.pace.source)&&id(x.control_source)&&Array.isArray(x.preferences)&&x.preferences.length<=16&&new Set(x.preferences.map((t:any)=>t.tag)).size===x.preferences.length&&x.preferences.every((t:any)=>t&&Object.keys(t).every(k=>['tag','choice','source'].includes(k))&&/^scene:(garden|bedroom|bathroom|sunset_beach|kitchen_intimacy|post_workout)$/.test(t.tag)&&['prefer','avoid'].includes(t.choice)&&id(t.source))}
export async function readCommercialContext(tx:SQL,owner:string,character:number){
 const columns=(await tx.execute('PRAGMA table_info(commercial_controls)')).rows
 if(!['context_revision','context_json'].every(n=>columns.some((c:any)=>c.name===n)))throw Error('commercial_context_schema_unavailable')
 for(const [name,type,defaultValue] of [['context_revision','INTEGER','0'],['context_json','TEXT',"'"+JSON.stringify(emptyContext())+"'"]]){
  const c=columns.find((c:any)=>c.name===name)
  if(c.type!==type||Number(c.notnull)!==1||c.dflt_value!==defaultValue)throw Error('commercial_context_schema_incompatible')
 }
 const ddl=String((await one(tx,"SELECT sql FROM sqlite_schema WHERE name='commercial_controls' AND type='table'"))?.sql??'').replace(/\s+/g,' ').toLowerCase()
 for(const c of ['context_revision integer not null default 0 check(typeof(context_revision)=\'integer\' and context_revision between 0 and 9007199254740991)',"check(json_valid(context_json) and coalesce(json_extract(context_json,'$.v')=1,0) and length(cast(context_json as blob))<=2048)"])if(!ddl.includes(c))throw Error('commercial_context_schema_incompatible')
 const row=await one(tx,'SELECT c.* FROM commercial_controls c JOIN user_characters u ON u.id=c.character_id AND u.telegram_id=c.user_id WHERE c.user_id=? AND c.character_id=?',[owner,character])
 if(!row)return {state:emptyContext(),revision:0,blocked:0,exists:false}
 const state=JSON.parse(row.context_json);if(!validContext(state)||!id(row.context_revision))throw Error('commercial_context_invalid')
 return {state,revision:Number(row.context_revision),blocked:Number(row.blocked),exists:true}
}
export async function updateCommercialContext(tx:SQL,owner:string,character:number,source:number,text:string,strictPhotoRequest=false){
 const verified=await one(tx,"SELECT content FROM conversation_history WHERE id=? AND telegram_id=? AND character_id=? AND role='user'",[source,owner,character])
 if(!verified||verified.content!==text)throw Error('commercial_source_invalid')

 const saved=await readCommercialContext(tx,owner,character),state=structuredClone(saved.state)
 if(!saved.exists)await tx.execute({sql:'INSERT OR IGNORE INTO commercial_controls(user_id,character_id) SELECT ?,? WHERE EXISTS(SELECT 1 FROM user_characters WHERE id=? AND telegram_id=?)',args:[owner,character,character,owner]})
 let changed=false,blocked=saved.blocked
 const norm=text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
 const pace=preference(text)
 if(pace&&source>state.pace.source){state.pace={value:pace==='reset'?'usual':pace,source};changed=true}
 const match=/^(me gustan? las fotos (?:en|de)|i (?:like|dislike) photos (?:in|at)|no me gustan las fotos (?:en|de)) (el |la )?(jardin|garden|habitacion|bedroom|bano|bathroom|playa|beach)[.!]?$/i.exec(norm.trim())
 const negative=!match&&/\b(?:no|sin|stop|never|don't|dont|not interested in|deja de)\b[^.!?]{0,55}\b(?:foto|fotos|fotografias|photo|photos|pics|pictures)\b/.test(norm)
 const positive=!negative&&(strictPhotoRequest
  ? immersivePhotoIntent(text)==='positive'||/^(?:quiero volver a recibir|vuelve a ofrecerme|resume(?: offering| sending)?) (?:las )?(?:fotos|fotografias|photos|pictures)[.!]?$/.test(norm.trim())
  : /\b(?:quiero|want|resume|volver a ofrecer|send|show)\b[^.!?]{0,40}\b(?:fotos?|photos?|pictures?|pics?)\b/.test(norm))
 if((negative||positive)&&source>state.control_source){blocked=negative?1:0;state.control_source=source;changed=true}
 if(match){const scenes:Record<string,string>={jardin:'garden',garden:'garden',habitacion:'bedroom',bedroom:'bedroom',bano:'bathroom',bathroom:'bathroom',playa:'sunset_beach',beach:'sunset_beach'},tag='scene:'+scenes[match[3]],old=state.preferences.find(t=>t.tag===tag)
 if(!old||source>old.source){if(!old&&state.preferences.length>=16)throw Error('commercial_context_capacity');state.preferences=state.preferences.filter(t=>t.tag!==tag);state.preferences.push({tag,choice:/no me|dislike/.test(match[1])?'avoid':'prefer',source});changed=true}}
 if(!changed)return saved
 const json=JSON.stringify(state);if(!validContext(state)||new TextEncoder().encode(json).length>2048)throw Error('commercial_context_invalid')
 const r=await tx.execute({sql:'UPDATE commercial_controls SET context_json=?,context_revision=context_revision+1,blocked=? WHERE user_id=? AND character_id=? AND context_revision=? RETURNING context_revision',args:[json,blocked,owner,character,saved.revision]})
 if(r.rows.length!==1)throw Error('commercial_context_conflict')
 return {state,revision:Number(r.rows[0].context_revision),blocked}
}
export function commercialVisualLevel(economicLevel:number,state:ContextState,latest=''){
 return resolveContentPolicy(economicLevel,{latestText:latest,rememberedPreference:state.pace.value}).effectiveLevel
}
export async function revalidateCommercialTerms(tx:SQL,owner:string,character:number,stored:any,enabled=COMMERCIAL_INTELLIGENCE_ENABLED){
 if(stored?.f_version!==1)return
 if(stored.media_revision!==undefined){if(!await mediaSchema(tx))throw Error('commercial_media_unavailable');const r=await commercialState(tx,owner,character);if(!r.enabled||r.state.blocked.includes('photo')||r.revision!==stored.media_revision)throw Error('commercial_opportunity_context_changed')}
 if(!enabled)throw Error('commercial_intelligence_disabled')
 const current=await readCommercialContext(tx,owner,character)
 const declined=await one(tx,"SELECT id FROM commercial_events WHERE user_id=? AND character_id=? AND kind='explicit_rejection' AND operation_ref=? LIMIT 1",[owner,character,'opportunity:'+stored.opportunity_id])
 if(current.blocked||declined)throw Error('commercial_opportunity_declined')
 if(current.revision!==stored.context_revision||commercialVisualLevel(stored.level,current.state)<stored.presentationLevel)throw Error('commercial_opportunity_context_changed')
}

export async function commercialAcceptanceReady(db:{execute?:(q:any)=>Promise<any>}){
 if(process.env.MULTIMEDIA_LEGACY_OPERATIONS_ENABLED!=='true'||process.env.IMAGE_LEGACY_OPERATIONS_ENABLED!=='true'||!db.execute)return false
 const rows=(await db.execute("SELECT name FROM sqlite_schema WHERE type='table' AND name IN('multimedia_operation_details','multimedia_existing_artifacts')")).rows
 return rows.length===2
}
