import {advanceNarrativeScene,assistantSceneProposal,emptyNarrativeScene,sceneCues,type NarrativeScene} from './immersive-scene-state'
import {acceptsNarrativeProposal,acknowledgesNarrativeEvent,characterProposal} from './narrative-recall'
import {preference} from './content-policy'
import {consolidateFeedback} from './narrative-feedback'
import {consolidateLearning} from './narrative-learning'
import {readMemory,redactSource,saveMemory,type State,type SQL} from './narrative-memory'
import {normalize,safeSource} from './narrative-memory-policy'
import {readNarrativeScene} from './immersive-scene-storage'
import {renderVisual,visualSceneFromText,VISUAL_SLOTS,type Components,type Slot} from './visual-context-protocol'
import type {RelationshipView} from './relationship-context'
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
  visual?: Partial<Record<Slot,VisualField>>
  mood?: Mood
  plan?: Plan
  proposal?: {id: string; text: string}
}
type ProjectionRow = {
  epoch: string
  revision: number
  admitted_order: number
  source_id: number
  document_json: string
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
  version: 1,scene:emptyNarrativeScene(),boundary:0,locationSource:0,
})

async function row(db: SQL, owner: string, character: number): Promise<ProjectionRow | undefined> {
  const {rows} = await db.execute({
    sql: 'SELECT * FROM conversation_projections WHERE user_id=? AND character_id=?',
    args:[owner,character],
  })
  return rows[0]
}

function documentFor(state: ProjectionRow | undefined, epoch: string): ProjectionDocument {
  return state?.epoch === epoch ? JSON.parse(state.document_json) : empty()
}

export async function readConversationProjection(db: SQL, state: State | null) {
  if (!state?.enabled || state.memory.paused) return {...empty(),sourceId:0,revision:-1}
  const stored=await row(db,state.user_id,state.character_id)
  const document=await readDocument(db,state,stored)
  const mood=document.mood&&Date.now()-document.mood.at<RELATIONSHIP_LIMITS.shortSeconds*1000?document.mood:undefined
  return {...document,mood,sourceId:stored?.epoch===state.epoch?stored.source_id:0,revision:stored?.revision??-1}
}

async function readDocument(db:SQL,state:State,stored?:ProjectionRow,before?:number):Promise<ProjectionDocument>{
 if(stored)return documentFor(stored,state.epoch)
 const legacy=await readNarrativeScene(db,state.user_id,state.character_id,state,true,before).catch(()=>null)
 if(!legacy?.hasRecords)return empty()
 const base=legacy.scene.location?visualSceneFromText(legacy.scene.location):undefined
 return {...empty(),scene:legacy.scene,boundary:legacy.through,locationSource:legacy.through,proposal:legacy.proposal,
   visual:base&&legacy.through?{scene:{value:{base},sources:[legacy.through]}}:undefined}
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

function advancePlan(previous:Plan|undefined,user:string,assistant:string,userId:number,assistantId:number,arrived:boolean){
 const normalized=normalize(user)
 if(previous&&(previous.status==='proposed'||previous.status==='agreed')){
  if(/^(?:cancela(?:mos)? (?:ese |el )?(?:plan|acuerdo)|no vayamos|mejor nos quedamos|cancel (?:that |the )?(?:plan|agreement)|let.s stay here)\b/.test(normalized)){
   return {...previous,updated:userId,status:'cancelled' as const}
  }
  if(previous.status==='agreed'&&(arrived||/^(?:ya cumplimos (?:el|ese) acuerdo|we (?:already )?did what we agreed)\b/.test(normalized))){
   return {...previous,updated:userId,status:'fulfilled' as const}
  }
  if(previous.status==='proposed'&&acceptsNarrativeProposal(user))return {...previous,updated:userId,status:'agreed' as const}
 }
 const proposal=characterProposal(assistant)
 return proposal?{text:proposal.text,source:assistantId,updated:assistantId,status:'proposed' as const}:previous
}

function authorized(state: State,id: number,text: string) {
  if (!safeSource(text)) return ''
  const masked=redactSource(state,id,text)
  return masked.excluded || masked.redacted.length ? '' : masked.text
}

/** Called by the canonical publication transaction, against verified, immutable messages. */
export async function applyConversationPublication(tx: SQL, input: Publication) {
  const {operation,owner,character,epoch,userId,assistantId,profile,count,advanced}=input
  const state=await readMemory(tx,owner,character)
  if (!state?.enabled || state.memory.paused || state.epoch!==epoch) return
  const {rows} = await tx.execute({
    sql: `SELECT a.admitted_order FROM conversation_projection_admissions a JOIN chat_operations o ON o.id=a.operation_id
      WHERE o.id=? AND o.user_id=? AND o.character_id=? AND o.status='published' AND o.user_message_id=?
        AND o.assistant_message_id=? AND a.epoch=? AND a.disposition='pending'`,
    args:[operation,owner,character,userId,assistantId,epoch],
  })
  const order=Number(rows[0]?.admitted_order)
  if (!Number.isSafeInteger(order) || order<=0) return
  const stored=await row(tx,owner,character)
  if (stored?.epoch===epoch && (stored.source_id>=assistantId || stored.admitted_order>=order)) return

  const previous=await readDocument(tx,state,stored,userId)
  const user=authorized(state,userId,input.user)
  const assistant=user ? authorized(state,assistantId,input.assistant) : ''
  const assistantCues=sceneCues(assistant,'assistant')
  const projected=advanceNarrativeScene(previous.scene,[...sceneCues(user,'user'),...assistantCues],previous.proposal?.text)
  const proposal=assistantSceneProposal(assistantCues)
  const document:ProjectionDocument={
    version:1,
    scene:projected.scene,
    boundary:projected.boundary ? userId : previous.boundary,
    locationSource:projected.boundary ? (projected.scene.location ? userId : 0) : previous.locationSource,
    proposal:proposal ? {id:operation,text:proposal} : undefined,
    visual:projected.boundary?{}:{...previous.visual},
    mood:projected.boundary?undefined:previous.mood,
    plan:advancePlan(previous.plan,user,assistant,userId,assistantId,
      !!previous.scene.route?.agreed&&!projected.scene.route&&!!projected.scene.location&&
        normalize(projected.scene.location)===normalize(previous.scene.route.text)),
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
  if (learning.state?.memory.paused) return true
  const feedback=advanced?await consolidateFeedback(tx,owner,character,profile,count,true):undefined
  const recent=feedback?.state??learning.state??state
  const pace=preference(user)
  if(pace&&userId>recent.memory.pace_source){
    await saveMemory(tx,recent,{...recent.memory,pace:pace==='reset'?'usual':pace,pace_source:userId},{work:null})
  }
  const revision=stored?.revision ?? -1
  const written=await tx.execute({
    sql: `INSERT INTO conversation_projections(user_id,character_id,epoch,revision,admitted_order,source_id,document_json)
      SELECT ?,?,?,?,?,?,? WHERE EXISTS(
        SELECT 1 FROM narrative_memories WHERE user_id=? AND character_id=? AND epoch=? AND enabled=1
      )
      ON CONFLICT(user_id,character_id) DO UPDATE SET epoch=excluded.epoch,revision=excluded.revision,
        admitted_order=excluded.admitted_order,source_id=excluded.source_id,document_json=excluded.document_json
      WHERE conversation_projections.revision=? AND conversation_projections.source_id<excluded.source_id
        AND (conversation_projections.epoch<>excluded.epoch OR conversation_projections.admitted_order<excluded.admitted_order)
      RETURNING revision`,
    args:[owner,character,epoch,revision+1,order,assistantId,JSON.stringify(document),owner,character,epoch,revision],
  })
  if (written.rows.length!==1) throw Error('conversation_projection_conflict')
  return true
}
