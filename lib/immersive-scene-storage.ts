import {redactSource,type ScenePrivacy} from './narrative-memory'
import {safeSource} from './narrative-memory-policy'
import {advanceNarrativeScene,assistantSceneProposal,emptyNarrativeScene,sceneCues} from './immersive-scene-state'

type SceneDB={execute(query:{sql:string;args:(string|number|null)[]}):Promise<{rows:readonly unknown[]}>}
type PublishedTurn={id:string;user_message_id:number;assistant_message_id:number;
 message:string;response_text:string;user_text:string|null;assistant_text:string|null;scene_epoch:string|null;has_scene:number;
 anchor:number|null;activity:number|null;plan:number|null;accepted_id:string|null;previous_id:string|null;latest_id:string}
type SceneReceipt={v:1;epoch:string|null;accepted?:string;anchor?:true;activity?:true;plan?:true}
const retainedSceneTurns=24
export const scenePersistenceAllowed=(privacy:ScenePrivacy|null)=>privacy?.enabled!==0&&!privacy?.memory.paused

function authorizedText(privacy:ScenePrivacy|null,id:number,text:string,ignoreFeedback=false){
 if(!safeSource(text))return ''
 if(!privacy)return text
 if(!ignoreFeedback&&id<=(privacy.memory.feedbackFloor??0))return ''
 const masked=redactSource(privacy,id,text)
 return masked.excluded||masked.redacted.length?'':masked.text
}

export async function readNarrativeScene(db:SceneDB,owner:string,character:number,privacy:ScenePrivacy|null,ignoreFeedback=false,before:number|null=null){
 const empty={scene:emptyNarrativeScene(),through:0,hasRecords:false,proposal:undefined as {id:string;text:string}|undefined}
 if(!scenePersistenceAllowed(privacy))return empty
 const {rows}=await db.execute({sql:`WITH latest AS (
   SELECT id FROM chat_operations WHERE user_id=? AND character_id=? AND status='published'
     AND (? IS NULL OR assistant_message_id<?)
   ORDER BY assistant_message_id DESC LIMIT 1
  ), matching AS (
   SELECT id,rowid AS admitted,CASE WHEN json_valid(metadata_json) THEN CASE WHEN json_type(metadata_json,'$.narrative_scene')='object' THEN json_extract(metadata_json,'$.narrative_scene') END END AS packet
   FROM chat_operations
   WHERE user_id=? AND character_id=? AND status='published' AND conversation_style='immersive'
     AND (? IS NULL OR assistant_message_id<?)
  ), valid AS (
   SELECT * FROM matching WHERE json_extract(packet,'$.v')=1 AND json_extract(packet,'$.epoch') IS ?
  ), recent AS (
   SELECT id FROM valid ORDER BY admitted DESC LIMIT ?
  ), anchors AS (
   SELECT id FROM valid WHERE json_extract(packet,'$.anchor')=1 ORDER BY admitted DESC LIMIT 4
  ), activities AS (
   SELECT id FROM valid WHERE json_extract(packet,'$.activity')=1 ORDER BY admitted DESC LIMIT 3
  ), plans AS (
   SELECT id FROM valid WHERE json_extract(packet,'$.plan')=1 ORDER BY admitted DESC LIMIT 4
  ), sources AS (
   SELECT id FROM recent UNION SELECT id FROM anchors UNION SELECT id FROM activities UNION SELECT id FROM plans UNION SELECT id FROM latest
  ), selected AS (
   SELECT o.*,o.rowid AS admitted,latest.id AS latest_id FROM chat_operations o CROSS JOIN latest
    WHERE o.user_id=? AND o.character_id=? AND o.status='published' AND o.conversation_style='immersive'
    AND (o.id IN (SELECT id FROM sources) OR o.id IN (SELECT json_extract(valid.packet,'$.accepted') FROM valid JOIN sources USING(id)))
  )
  SELECT o.id,o.conversation_style,o.user_message_id,o.assistant_message_id,o.message,o.response_text,o.latest_id,
    u.content AS user_text,a.content AS assistant_text,
    CASE WHEN json_valid(o.metadata_json) THEN json_extract(o.metadata_json,'$.narrative_scene.v') END AS has_scene,
    CASE WHEN json_valid(o.metadata_json) THEN json_extract(o.metadata_json,'$.narrative_scene.epoch') END AS scene_epoch,
    CASE WHEN json_valid(o.metadata_json) THEN json_extract(o.metadata_json,'$.narrative_scene.anchor') END AS anchor,
    CASE WHEN json_valid(o.metadata_json) THEN json_extract(o.metadata_json,'$.narrative_scene.activity') END AS activity,
    CASE WHEN json_valid(o.metadata_json) THEN json_extract(o.metadata_json,'$.narrative_scene.plan') END AS plan,
    CASE WHEN json_valid(o.metadata_json) THEN json_extract(o.metadata_json,'$.narrative_scene.accepted') END AS accepted_id,
    CASE WHEN json_valid(o.metadata_json) THEN CASE WHEN json_extract(o.metadata_json,'$.narrative_scene.accepted') IS NOT NULL THEN
     (SELECT p.id FROM chat_operations p WHERE p.user_id=o.user_id AND p.character_id=o.character_id AND p.status='published'
      AND p.assistant_message_id<o.user_message_id ORDER BY p.assistant_message_id DESC LIMIT 1) END END AS previous_id
  FROM selected o
   LEFT JOIN conversation_history u ON u.id=o.user_message_id AND u.telegram_id=o.user_id AND u.character_id=o.character_id AND u.role='user'
   LEFT JOIN conversation_history a ON a.id=o.assistant_message_id AND a.telegram_id=o.user_id AND a.character_id=o.character_id AND a.role='assistant'
  ORDER BY o.admitted`,args:[owner,character,before,before,owner,character,before,before,privacy?.epoch??null,retainedSceneTurns,owner,character]})
 let scene=empty.scene,through=0,hasRecords=false,proposal=empty.proposal
 const proposals=new Map<string,string>()
 for(const turn of rows as PublishedTurn[]){
  const user=turn.user_text===turn.message?authorizedText(privacy,turn.user_message_id,turn.user_text,ignoreFeedback):''
  const reply=user&&turn.assistant_text===turn.response_text?authorizedText(privacy,turn.assistant_message_id,turn.assistant_text,ignoreFeedback):''
  const assistant=sceneCues(reply,'assistant')
  const offer=assistantSceneProposal(assistant)
  if(turn.id===turn.latest_id&&offer)proposal={id:turn.id,text:offer}
  if(offer)proposals.set(turn.id,offer) // Exact source, including pre-deployment proposals referenced by new acceptances.
  if(turn.has_scene!==1||turn.scene_epoch!==(privacy?.epoch??null))continue
  hasRecords=true
  if(!user){
   // A deleted or redacted transition cannot resurrect the previous location.
   if(turn.anchor){scene=emptyNarrativeScene();through=Math.max(through,turn.user_message_id)}
   if(turn.activity)scene.activity=undefined
   if(turn.plan)scene.route=undefined
   continue
  }
  const accepted=turn.accepted_id&&turn.accepted_id===turn.previous_id?proposals.get(turn.accepted_id):undefined
  const advanced=advanceNarrativeScene(scene,[...sceneCues(user,'user'),...assistant],accepted)
  if(advanced.boundary)through=Math.max(through,turn.user_message_id)
  scene=advanced.scene
 }
 return {scene,through,hasRecords,proposal}
}

export function makeSceneReceipt(user:string,reply:string,privacy:ScenePrivacy|null,proposal?:{id:string;text:string}):SceneReceipt|undefined{
 if(!scenePersistenceAllowed(privacy)||!safeSource(user))return
 const userCues=sceneCues(user,'user'),assistant=sceneCues(reply,'assistant')
 if(!userCues.length&&!assistant.length)return
 const accepted=proposal&&userCues.some(cue=>cue.kind==='accept')?proposal.id:undefined
 return {v:1,epoch:privacy?.epoch??null,...(accepted?{accepted}:{}),
  ...(userCues.some(cue=>cue.kind==='place'||cue.kind==='leave'||cue.kind==='clear')?{anchor:true}:{}),
  ...(userCues.some(cue=>cue.kind==='activity')?{activity:true}:{}),
  ...(accepted||userCues.some(cue=>cue.kind==='proposal'||cue.kind==='reject')?{plan:true}:{})}
}
