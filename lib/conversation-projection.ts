import {advanceNarrativeScene,assistantSceneProposal,emptyNarrativeScene,sceneCues,type NarrativeScene} from './immersive-scene-state'
import {acceptsNarrativeProposal,acknowledgesNarrativeEvent,characterProposal} from './narrative-recall'
import {preference} from './content-policy'
import {consolidateFeedback} from './narrative-feedback'
import {consolidateLearning} from './narrative-learning'
import {readMemory,redactSource,saveMemory,type State,type SQL} from './narrative-memory'
import {normalize,safeSource} from './narrative-memory-policy'
import {readNarrativeScene} from './immersive-scene-storage'
import {renderVisual,visualSceneFromText,VISUAL_SLOTS,type Components,type Slot} from './visual-context-protocol'
import {readRelationship,type RelationshipView} from './relationship-context'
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
  legacyFamiliarity?: number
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
  const stored=storedDocument(state.conversation_json)
  return before===undefined?stored:{...stored,boundary:stored.boundary}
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
  const legacyVisual=await visualModule.readLegacyVisualState(db,state.user_id,state.character_id,state)
  if(legacyVisual&&Object.keys(legacyVisual.document.fields).length){
   document.visual={...(document.visual??{}),...legacyVisual.document.fields}
  }
 }catch{/* Legacy schema absent or incompatible: it is never a dependency of the unified path. */}
 try{
  const legacyRelationship=await readRelationship(db,state.user_id,state.character_id,-1,state)
  if(legacyRelationship?.epoch===state.epoch){
   if(Number.isSafeInteger(legacyRelationship.view.familiarity)&&legacyRelationship.view.familiarity>0){
    document.legacyFamiliarity=Math.min(3,legacyRelationship.view.familiarity)
   }
   if(!legacyRelationship.expired&&legacyRelationship.view.emotion!=='neutral'&&legacyRelationship.document.feeling){
    document.mood={emotion:legacyRelationship.view.emotion,intensity:legacyRelationship.view.intensity,
      confidence:legacyRelationship.view.confidence,at:legacyRelationship.document.feeling.at}
   }
  }
 }catch{/* A revocated, expired or incompatible legacy relationship is not imported. */}
 return document
}

export async function corroboratedFamiliarity(db:SQL,state:State){
 const experiences=state.memory.items.filter(item=>item.confirmed&&item.source>0&&
   /^(?:character-event:|character-proposal:)/.test(item.key)&&item.support?.length===1)
 if(!experiences.length)return {familiarity:0,shared:0,agreements:0}
 const ids=[...new Set(experiences.flatMap(item=>[item.source,...item.support!]))]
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
  const event=source.get(item.source),ack=source.get(item.support![0])
  return event?.role==='assistant'&&ack?.role==='user'&&
   authorized(state,item.source,event.content).slice(item.start,item.end)===item.text&&
   (item.key.startsWith('character-proposal:')?acceptsNarrativeProposal:acknowledgesNarrativeEvent)(authorized(state,item.support![0],ack.content))
 })
 const shared=new Set(verified.filter(item=>item.key.startsWith('character-event:')).map(item=>item.source)).size
 const agreements=new Set(verified.filter(item=>item.key.startsWith('character-proposal:')).map(item=>item.source)).size
 return {familiarity:Math.min(3,shared+agreements),shared,agreements}
}

export function projectedRelationshipView(mood:Mood|undefined,familiarity:number):RelationshipView{
 return {emotion:mood?.emotion??'neutral',intensity:mood?.intensity??0,confidence:mood?.confidence??0,familiarity}
}

export async function readProjectedRelationship(db:SQL,state:State|null){
 if(!state?.enabled||state.memory.paused)return null
 const [projection,bond]=await Promise.all([readConversationProjection(db,state),corroboratedFamiliarity(db,state)])
 const familiarity=Math.max(bond.familiarity,projection.legacyFamiliarity??0)
 return {view:projectedRelationshipView(projection.mood,familiarity),epoch:state.epoch,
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

function advancePlans(previous:ProjectionDocument,user:string,assistant:string,userId:number,assistantId:number,arrived:boolean){
 const seeded=previous.plans??(previous.plan?[previous.plan]:[])
 const flat=seeded.map(item=>({...item}))
 const settled=new Set<number>(previous.settledPlanSources??[])
 const open=()=>flat.map((plan,index)=>({plan,index})).filter(({plan})=>plan.status==='proposed'||plan.status==='agreed')
 const latest=(statuses:Plan['status'][])=>open().filter(({plan})=>statuses.includes(plan.status))
   .sort((a,b)=>(b.plan.updated-a.plan.updated)||(b.index-a.index))[0]
 const normalized=normalize(user)
 if(cancelPlan.test(normalized)){
  const target=latest(['proposed','agreed'])
  if(target){flat[target.index]={...target.plan,updated:userId,status:'cancelled'};settled.add(target.plan.source)}
 }else if(arrived||fulfilledPlan.test(normalized)){
  const target=latest(['agreed'])
  if(target){flat[target.index]={...target.plan,updated:userId,status:'fulfilled'};settled.add(target.plan.source)}
 }else if(acceptsNarrativeProposal(user)){
  const target=latest(['proposed'])
  if(target)flat[target.index]={...target.plan,updated:userId,status:'agreed'}
 }
 const proposal=characterProposal(assistant)
 if(proposal)flat.push({text:proposal.text,source:assistantId,updated:assistantId,status:'proposed'})
 const ordered=flat.map((plan,index)=>({plan,index})).sort((a,b)=>(a.plan.source-b.plan.source)||(a.index-b.index)).map(item=>item.plan)
 const openPlans=ordered.filter(plan=>plan.status==='proposed'||plan.status==='agreed')
 const settledPlans=ordered.filter(plan=>plan.status==='fulfilled'||plan.status==='cancelled').slice(-8)
 const kept=[...openPlans,...settledPlans].sort((a,b)=>a.source-b.source||a.updated-b.updated)
 const primary=[...ordered].sort((a,b)=>(b.updated-a.updated)||(b.source-a.source))[0]
 return {plans:kept,plan:primary,settledPlanSources:[...settled].slice(-24)}
}

function authorized(state: State,id: number,text: string) {
 if (!safeSource(text)) return ''
 const masked=redactSource(state,id,text)
 return masked.excluded || masked.redacted.length ? '' : masked.text
}

/** Applies one admitted update to the single narrative authority inside its caller's transaction. */
export async function applyConversationPublication(tx: SQL, input: Publication):Promise<'applied'|'stale'> {
 const {operation,owner,character,epoch,userId,assistantId,profile,count,advanced}=input
 const state=await readMemory(tx,owner,character)
 if (!state?.enabled || state.memory.paused || state.epoch!==epoch) return 'stale'
 const {rows} = await tx.execute({
  sql: `SELECT a.admitted_order FROM conversation_projection_admissions a JOIN chat_operations o ON o.id=a.operation_id
    WHERE o.id=? AND o.user_id=? AND o.character_id=? AND o.status='published' AND o.user_message_id=?
      AND o.assistant_message_id=? AND a.epoch=? AND a.disposition='pending'`,
  args:[operation,owner,character,userId,assistantId,epoch],
 })
 const order=Number(rows[0]?.admitted_order)
 if (!Number.isSafeInteger(order) || order<=0) return 'stale'
 const previous=await readDocument(tx,state,userId)
 if (state.conversation_json && ((previous.sourceId??0)>=assistantId || (previous.admittedOrder??0)>=order)) return 'stale'

 const user=authorized(state,userId,input.user)
 const assistant=user ? authorized(state,assistantId,input.assistant) : ''
 const assistantCues=sceneCues(assistant,'assistant')
 const projected=advanceNarrativeScene(previous.scene,[...sceneCues(user,'user'),...assistantCues],previous.proposal?.text)
 const proposal=assistantSceneProposal(assistantCues)
 const planState=advancePlans(previous,user,assistant,userId,assistantId,
  !!previous.scene.route?.agreed&&!projected.scene.route&&!!projected.scene.location&&
    normalize(projected.scene.location)===normalize(previous.scene.route.text))
 const document:ProjectionDocument={
  version:1,
  sourceId:assistantId,
  admittedOrder:order,
  legacyFamiliarity:previous.legacyFamiliarity,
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
 const learning=await consolidateLearning(tx,owner,character,operation,advanced?profile:'recurring_free',count,user,input.assistant,{
  deterministicOnly:!advanced,scopedPreferences:true,corroboratedOnly:true,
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
 return 'applied'
}
