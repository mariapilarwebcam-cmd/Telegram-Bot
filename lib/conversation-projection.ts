import {conversationLearningMode,enqueueConversationLearning} from './conversation-learning-jobs'
import {advanceNarrativeScene,assistantSceneProposal,emptyNarrativeScene,sceneCues,type NarrativeScene} from './immersive-scene-state'
import {acceptsNarrativeProposal,acknowledgesNarrativeEvent,characterProposal} from './narrative-recall'
import {preference} from './content-policy'
import {consolidateFeedback} from './narrative-feedback'
import {consolidateLearning} from './narrative-learning'
import {readMemory,redactSource,saveMemory,type State,type SQL} from './narrative-memory'
import {normalize,safeSource} from './narrative-memory-policy'
import {readNarrativeScene} from './immersive-scene-storage'
import {renderVisual,visualSceneFromText,VISUAL_SLOTS,type Components,type Slot} from './visual-context-protocol'
import {readRelationship,eligibleExperiences,type RelationshipView} from './relationship-context'
import {relationshipChange,EMOTIONS,RELATIONSHIP_LIMITS,type Emotion,type EmotionalChange} from './relationship-context-protocol'
import type {EconomicProfile} from './chat-resource-policy'

export type ProjectionVisualChange = {slot:Slot;value:Components|null;role:'user'|'assistant';start:number;end:number}
type VisualField={value:Components;sources:number[]}
type Mood={emotion:Emotion;intensity:number;confidence:number;at:number}
type Plan={text:string;source:number;updated:number;status:'proposed'|'agreed'|'fulfilled'|'cancelled'}
type ProjectionDocument = {
  version: 1
  scene: NarrativeScene
  boundary: number
  locationSource: number
  sourceId?: number
  admittedOrder?: number
  visual?: Partial<Record<Slot,VisualField>>
  mood?: Mood
  plan?: Plan
  plans?: Plan[]
  settledPlanSources?: number[]
  proposal?: {id: string; text: string}
}
type Publication = {
  operation: string
  owner: string
  character: number
  epoch: string
  userId: number
  assistantId: number
  user: string
  assistant: string
  profile: EconomicProfile
  count: number
  advanced: boolean
  visual?: ProjectionVisualChange[]
  mood?: EmotionalChange
}
const empty = (): ProjectionDocument => ({
  version: 1,scene:emptyNarrativeScene(),boundary:0,locationSource:0,sourceId:0,admittedOrder:0,
})

function storedDocument(raw:string):ProjectionDocument{
 const value=JSON.parse(raw)
 if(!value||value.version!==1||!value.scene||!Array.isArray(value.scene.events)
   ||!Number.isSafeInteger(value.boundary)||!Number.isSafeInteger(value.locationSource))throw Error('conversation_projection_invalid')
 return {...empty(),...value,plans:Array.isArray(value.plans)?value.plans:(value.plan?[value.plan]:[])}
}

export async function readConversationProjection(db: SQL, state: State | null) {
 if (!state?.enabled || state.memory.paused) return {...empty(),sourceId:0,revision:-1}
 const document=await readDocument(db,state)
 const mood=document.mood&&Date.now()-document.mood.at<RELATIONSHIP_LIMITS.shortSeconds*1000?document.mood:undefined
 return {...document,mood,sourceId:document.sourceId??0,revision:state.revision}
}

async function readDocument(db:SQL,state:State,before?:number):Promise<ProjectionDocument>{
 if(state.conversation_json){
  return storedDocument(state.conversation_json)
 }
 let document=empty()
 const legacy=await readNarrativeScene(db,state.user_id,state.character_id,state,true,before).catch(()=>null)
 if(legacy?.hasRecords){
  const base=legacy.scene.location?visualSceneFromText(legacy.scene.location):undefined
  document={...document,scene:legacy.scene,boundary:legacy.through,locationSource:legacy.through,proposal:legacy.proposal,
    visual:base&&legacy.through?{scene:{value:{base},sources:[legacy.through]}}:undefined}
 }
 // One-time compatible import. After the first unified write, conversation_json is
 // authoritative and legacy tables are no longer consulted by the active path.
 try{
  const visualModule=await import('./visual-context-state')
  const legacyVisual=await visualModule.readLegacyVisualState(db,state.user_id,state.character_id,state,false)
  if(legacyVisual&&Object.keys(legacyVisual.document.fields).length){
   const fields=Object.fromEntries(Object.entries(legacyVisual.document.fields).filter(([slot,field])=>
    slot!=='scene'&&field&&field.sources.every(source=>before===undefined||source<before)))
   document.visual={...fields,...document.visual}
  }
 }catch{/* Legacy schema absent or incompatible: it is never a dependency of the unified path. */}
 try{
  const legacyRelationship=await readRelationship(db,state.user_id,state.character_id,-1,state)
  if(legacyRelationship?.epoch===state.epoch){
   if(!legacyRelationship.expired&&legacyRelationship.view.emotion!=='neutral'&&legacyRelationship.document.feeling&&
      (before===undefined||legacyRelationship.document.feeling.source<before)){
    document.mood={emotion:legacyRelationship.view.emotion,intensity:legacyRelationship.view.intensity,
      confidence:legacyRelationship.view.confidence,at:legacyRelationship.document.feeling.at*1000}
   }
  }
 }catch{/* A revocated, expired or incompatible legacy relationship is not imported. */}
 return document
}

export async function corroboratedFamiliarity(db:SQL,state:State){
 const eligibleLegacy=new Set(eligibleExperiences(state).map(item=>item.id))
 const legacyCandidates=new Set(state.memory.items.filter(item=>item.kind==='event'&&item.confirmed&&item.source>0&&
   eligibleLegacy.has(item.id)&&(!item.support||item.support.length===1&&item.support[0]===item.source)).map(item=>item.id))
 const experiences=state.memory.items.filter(item=>item.confirmed&&item.source>0&&
   (item.kind==='event'||/^(?:character-event:|character-proposal:)/.test(item.key))&&
   (item.support?.length===1||legacyCandidates.has(item.id)))
 if(!experiences.length)return {familiarity:0,shared:0,agreements:0}
 const ids=[...new Set(experiences.flatMap(item=>[item.source,...(item.support??[])]))]
 const {rows}=await db.execute({
  sql:`SELECT h.id,h.role,h.content FROM conversation_history h WHERE h.telegram_id=? AND h.character_id=?
    AND h.id IN (${ids.map(()=>'?').join(',')}) AND EXISTS(
      SELECT 1 FROM chat_operations o WHERE o.user_id=h.telegram_id AND o.character_id=h.character_id
        AND o.status='published' AND o.conversation_style='immersive'
        AND (h.role='assistant' AND o.assistant_message_id=h.id OR h.role='user' AND o.user_message_id=h.id)
    )`,
  args:[state.user_id,state.character_id,...ids],
 })
 const source=new Map<number,{role:string;content:string}>(rows.map((entry:any)=>[Number(entry.id),entry]))
 const verified=experiences.filter(item=>{
  const event=source.get(item.source)
  if(!event||authorized(state,item.source,event.content).slice(item.start,item.end)!==item.text)return false
  // Legacy direct user experience: verified against its canonical user message.
  // Historical items are converted to the current Fact support shape on write.
  if(legacyCandidates.has(item.id)&&event.role==='user'&&
     (!item.support||item.support.length===1&&item.support[0]===item.source))return true
  const ack=item.support?.length===1?source.get(item.support[0]):undefined
  return event.role==='assistant'&&ack?.role==='user'&&
   (item.key.startsWith('character-proposal:')?acceptsNarrativeProposal:acknowledgesNarrativeEvent)(authorized(state,item.support![0],ack.content))
 })
 const shared=new Set(verified.filter(item=>!item.key.startsWith('character-proposal:')).map(item=>item.source)).size
 const agreements=new Set(verified.filter(item=>item.key.startsWith('character-proposal:')).map(item=>item.source)).size
 return {familiarity:Math.min(3,shared+agreements),shared,agreements}
}

export function projectedRelationshipView(mood:Mood|undefined,familiarity:number):RelationshipView{
 return {emotion:mood?.emotion??'neutral',intensity:mood?.intensity??0,confidence:mood?.confidence??0,familiarity}
}

export async function readProjectedRelationship(db:SQL,state:State|null){
 if(!state?.enabled||state.memory.paused)return null
 const [projection,bond]=await Promise.all([readConversationProjection(db,state),corroboratedFamiliarity(db,state)])
 return {view:projectedRelationshipView(projection.mood,bond.familiarity),epoch:state.epoch,
   revision:projection.revision,through:projection.sourceId}
}

const declaredMoods:Readonly<Record<string,Emotion>>={
 feliz:'joy',contenta:'joy',contento:'joy',happy:'joy',tranquila:'calm',tranquilo:'calm',calm:'calm',
 sad:'sadness',triste:'sadness',worried:'concern',preocupada:'concern',preocupado:'concern',
}

export function planInstruction(plan:Plan|undefined){
 return plan?'\nLatest narrative plan: '+JSON.stringify(plan.text)+'. Status: '+plan.status
   +'. Use this status when recalling the plan. A proposal or agreement never establishes arrival or permission.':''
}

const cancelPlan=/^(?:cancela(?:mos)? (?:ese |el )?(?:plan|acuerdo)|no vayamos|mejor nos quedamos|cancel (?:that |the )?(?:plan|agreement)|let.s stay here)\b/
const fulfilledPlan=/^(?:ya cumplimos (?:el|ese) acuerdo|we (?:already )?did what we agreed)\b/

function advancePlans(previous:ProjectionDocument,user:string,assistant:string,userId:number,assistantId:number){
 const plans=(previous.plans??(previous.plan?[previous.plan]:[])).map(plan=>({...plan}))
 const settled=new Set(previous.settledPlanSources??[])
 const arrival=sceneCues(user,'user').filter(cue=>cue.kind==='place').at(-1)?.text
 const destination=(plan:Plan)=>sceneCues(plan.text,'assistant').find(cue=>cue.kind==='proposal')?.text
 const normalized=normalize(user)
 const locate=(plan:Plan)=>{
  const place=destination(plan)
  return !!place&&normalized.includes(normalize(place))
 }
 const open=plans.filter(plan=>plan.status==='proposed'||plan.status==='agreed')
 const select=(candidates:Plan[])=>{
  const mentioned=candidates.filter(locate)
  return mentioned.length===1?mentioned[0]:mentioned.length===0&&candidates.length===1?candidates[0]:undefined
 }
 const close=(plan:Plan|undefined,status:'fulfilled'|'cancelled')=>{
  if(!plan)return
  plan.status=status
  plan.updated=userId
  settled.add(plan.source)
 }
 if(cancelPlan.test(normalized))close(select(open),'cancelled')
 else if(arrival){
  const agreed=open.filter(plan=>plan.status==='agreed'&&normalize(destination(plan)??'')===normalize(arrival))
  if(agreed.length===1)close(agreed[0],'fulfilled')
 }else if(fulfilledPlan.test(normalized))close(select(open.filter(plan=>plan.status==='agreed')),'fulfilled')
 else if(acceptsNarrativeProposal(user)){
  const latest=open.find(plan=>plan.status==='proposed'&&plan.source===previous.plan?.source)
  if(latest){latest.status='agreed';latest.updated=userId}
 }
 const proposal=characterProposal(assistant)
 if(proposal)plans.push({text:proposal.text,source:assistantId,updated:assistantId,status:'proposed'})
 const recent=(a:Plan,b:Plan)=>b.updated-a.updated||b.source-a.source
 const agreed=plans.filter(plan=>plan.status==='agreed').sort(recent).slice(0,12)
 const proposed=plans.filter(plan=>plan.status==='proposed').sort(recent).slice(0,12-agreed.length)
 const closed=plans.filter(plan=>plan.status==='fulfilled'||plan.status==='cancelled').sort(recent).slice(0,8)
 const kept=[...agreed,...proposed,...closed].sort(recent)
 return {plans:kept,plan:kept[0],settledPlanSources:[...settled].slice(-24)}
}

function authorized(state: State,id: number,text: string) {
 if (!safeSource(text)) return ''
 const masked=redactSource(state,id,text)
 return masked.excluded || masked.redacted.length ? '' : masked.text
}

async function verifiedLegacyExperienceIds(db:SQL,state:State){
 const eligible=new Set(eligibleExperiences(state).map(item=>item.id))
 const candidates=state.memory.items.filter(item=>item.kind==='event'&&item.confirmed&&item.source>0&&
   eligible.has(item.id)&&(!item.support||item.support.length===1&&item.support[0]===item.source))
 if(!candidates.length)return new Set<string>()
 const ids=[...new Set(candidates.map(item=>item.source))]
 const {rows}=await db.execute({sql:`SELECT h.id,h.role,h.content FROM conversation_history h WHERE h.telegram_id=?
   AND h.character_id=? AND h.role='user' AND h.id IN (${ids.map(()=>'?').join(',')})
   AND EXISTS(SELECT 1 FROM chat_operations o WHERE o.user_id=h.telegram_id AND o.character_id=h.character_id
     AND o.status='published' AND o.conversation_style='immersive' AND o.user_message_id=h.id)`,
  args:[state.user_id,state.character_id,...ids]})
 const source=new Map<number,{role:string;content:string}>(rows.map((row:any)=>[Number(row.id),row]))
 return new Set(candidates.filter(item=>{
  const event=source.get(item.source)
  return event?.role==='user'&&authorized(state,item.source,event.content).slice(item.start,item.end)===item.text
 }).map(item=>item.id))
}

/** Converts verified historical direct user experiences to the current support marker. */
export async function migrateLegacyExperienceFacts(db:SQL,state:State):Promise<State>{
 const ids=await verifiedLegacyExperienceIds(db,state)
 if(!ids.size)return state
 const memory=structuredClone(state.memory)
 let changed=false
 memory.items=memory.items.map(item=>{
  if(!ids.has(item.id)||item.support)return item
  changed=true
  return {...item,support:[item.source]}
 })
 return changed?await saveMemory(db,state,memory):state
}

/** Applies one admitted update to the single narrative authority inside its caller's transaction. */
export async function applyConversationPublication(tx: SQL, input: Publication):Promise<'applied'|'stale'|'deferred'> {
 const {operation,owner,character,epoch,userId,assistantId,profile,count,advanced}=input
  let state=await readMemory(tx,owner,character)
  if (!state?.enabled || state.memory.paused || state.epoch!==epoch) return 'stale'
  state=await migrateLegacyExperienceFacts(tx,state)
 const {rows} = await tx.execute({
  sql: `SELECT a.admitted_order, EXISTS(
      SELECT 1 FROM chat_operations older JOIN conversation_projection_admissions task ON task.operation_id=older.id
      WHERE older.user_id=o.user_id AND older.character_id=o.character_id AND older.status='published'
        AND older.assistant_message_id<o.assistant_message_id AND task.admitted_order<a.admitted_order
        AND task.epoch=a.epoch AND task.disposition='pending'
    ) AS waiting
    FROM conversation_projection_admissions a JOIN chat_operations o ON o.id=a.operation_id
    JOIN conversation_history u ON u.id=o.user_message_id AND u.telegram_id=o.user_id AND u.character_id=o.character_id AND u.role='user' AND u.content=o.message
    JOIN conversation_history r ON r.id=o.assistant_message_id AND r.telegram_id=o.user_id AND r.character_id=o.character_id AND r.role='assistant' AND r.content=o.response_text
    WHERE o.id=? AND o.user_id=? AND o.character_id=? AND o.status='published' AND o.user_message_id=?
      AND o.assistant_message_id=? AND a.epoch=? AND a.disposition='pending'`,
  args:[operation,owner,character,userId,assistantId,epoch],
 })
 const order=Number(rows[0]?.admitted_order)
 if (!Number.isSafeInteger(order) || order<=0) return 'stale'
 if(rows[0].waiting)return 'deferred'
 const previous=await readDocument(tx,state,userId)
 if (state.conversation_json && ((previous.sourceId??0)>=assistantId || (previous.admittedOrder??0)>=order)) return 'stale'

 const user=authorized(state,userId,input.user)
 const assistant=user ? authorized(state,assistantId,input.assistant) : ''
 const assistantCues=sceneCues(assistant,'assistant')
 const projected=advanceNarrativeScene(previous.scene,[...sceneCues(user,'user'),...assistantCues],previous.proposal?.text)
 const proposal=assistantSceneProposal(assistantCues)
 const planState=advancePlans(previous,user,assistant,userId,assistantId)
 const document:ProjectionDocument={
  version:1,
  sourceId:assistantId,
  admittedOrder:order,
  scene:projected.scene,
  boundary:projected.boundary ? userId : previous.boundary,
  locationSource:projected.boundary ? (projected.scene.location ? userId : 0) : previous.locationSource,
  proposal:proposal ? {id:operation,text:proposal} : undefined,
  visual:projected.boundary?{}:{...previous.visual},
  mood:projected.boundary?undefined:previous.mood,
  plan:planState.plan,
  plans:planState.plans,
  settledPlanSources:planState.settledPlanSources,
 }
 const base=projected.scene.location?visualSceneFromText(projected.scene.location):undefined
 if(base&&document.locationSource)document.visual!.scene={value:{base},sources:[document.locationSource]}
 else delete document.visual!.scene
 if(advanced)for(const change of input.visual??[]){
  if(change.slot==='scene'||!VISUAL_SLOTS.includes(change.slot))continue
  const text=change.role==='user'?user:assistant
  if(!text||!safeSource(text.slice(change.start,change.end)))continue
  if(change.value===null)delete document.visual![change.slot]
  else if(renderVisual(change.slot,change.value,5,'female')||renderVisual(change.slot,change.value,5,'male')){
   document.visual![change.slot]={value:change.value,sources:[change.role==='user'?userId:assistantId]}
  }
 }
 const mood=input.mood&&assistant&&relationshipChange([EMOTIONS.indexOf(input.mood.emotion),input.mood.intensity,1,input.mood.start,input.mood.end,input.mood.confidence??1],[{role:'user',content:user}],assistant)
 const statement=/^(?:me siento|estoy|i (?:feel|am)|i'm) (?:muy |very )?(feliz|content[oa]|tranquil[oa]|triste|preocupad[oa]|happy|calm|sad|worried)\b/.exec(normalize(assistant))
 const declared=statement&&declaredMoods[statement[1]]
 if(mood)document.mood={emotion:mood.emotion,intensity:mood.intensity,confidence:mood.confidence??1,at:Date.now()}
 else if(declared)document.mood={emotion:declared,intensity:1,confidence:1,at:Date.now()}
 const semanticMode=await conversationLearningMode(tx)
 const learning=await consolidateLearning(tx,owner,character,operation,advanced?profile:'recurring_free',count,user,input.assistant,{
  deterministicOnly:!advanced||semanticMode==='active',scopedPreferences:true,corroboratedOnly:true,
 })
 if (learning.state?.memory.paused) {
  await saveMemory(tx,learning.state,learning.state.memory,{work:null,conversationJson:null})
  return 'applied'
 }
 const feedback=advanced?await consolidateFeedback(tx,owner,character,profile,count,true):undefined
 let recent=feedback?.state??learning.state??state
 const pace=preference(user)
 if(pace&&userId>recent.memory.pace_source){
  recent=await saveMemory(tx,recent,{...recent.memory,pace:pace==='reset'?'usual':pace,pace_source:userId},{work:null})
 }
 await saveMemory(tx,recent,recent.memory,{work:null,conversationJson:JSON.stringify(document)})
 if(semanticMode&&user)await enqueueConversationLearning(tx,recent,{operation,source:userId,order,text:user,profile:advanced?profile:'recurring_free',mode:semanticMode})
 return 'applied'
}
