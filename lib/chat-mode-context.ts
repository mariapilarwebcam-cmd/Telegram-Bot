import {semanticSpans} from './conversation-semantic-spans'
export {projectImmersiveContext} from './immersive-scene'
import {isConversationStyle,NATURAL_CONVERSATION_ENABLED,type ConversationStyle} from './conversation-style'
import {createHash} from 'node:crypto'
import {explicitFact,type Memory} from './narrative-memory-policy'
import {asksForChatMemory,chatMemoryHeader,chatMemoryLine,selectChatMemory,selectMemory} from './narrative-memory-selection'
import {acceptsNarrativeProposal,acknowledgesNarrativeEvent,activeDeclarations,characterMemory} from './narrative-recall'
import type {EconomicProfile} from './chat-resource-policy'
import type {VisualSnapshot} from './visual-context-state'
import type {RelationshipSnapshot} from './relationship-context'
import {EMOTIONS,RELATIONSHIP_LIMITS,type EmotionalChange} from './relationship-context-protocol'
import {renderVisual,VISUAL_SLOTS,type VisualDelta,type Components,type Slot} from './visual-context-protocol'

type ModeDB = {execute: (statement: {sql:string;args: Array<string|number>}) => Promise<{rows: readonly unknown[]}>}
type Message = {id:number;role:string;content:string;created_at:string;display_bubbles_json?:string|null;final_bubbles?:number|null;mode_moment_json?:string|null;mode_reply?:string|null;mode_epoch?:string|null}
const digest=(text:string)=>createHash('sha256').update(text).digest('hex')

export async function hasChatOpeningStyle(db:ModeDB) {
  const result=await db.execute({sql:"SELECT 1 FROM pragma_table_info('conversation_history') WHERE name='chat_opening_style'",args:[]})
  return result.rows.length===1
}

async function hasChatTurnStyle(db:ModeDB) {
  const result=await db.execute({sql:"SELECT 1 FROM pragma_table_info('chat_operations') WHERE name='conversation_style'",args:[]})
  return result.rows.length===1
}

export async function readChatMessageStyles(db:ModeDB,owner:string,character:number,ids:readonly number[],finalBubbleIds?:Set<number>) {
  const selected=[...new Set(ids.filter(id=>Number.isSafeInteger(id)&&id>0))]
  const styles=new Map<number,ConversationStyle>()
  if(!selected.length||!await hasChatTurnStyle(db))return styles
  const opening=await hasChatOpeningStyle(db)
  const marks=selected.map(()=>'?').join(',')
  const finalBubbles=finalBubbleIds?", CASE WHEN h.role='assistant' AND json_valid(o.metadata_json) THEN json_extract(o.metadata_json,'$.display_bubbles_final') END AS final_bubbles":""
  const base=`SELECT h.id,${opening?'COALESCE(o.conversation_style,h.chat_opening_style)':'o.conversation_style'} AS style${finalBubbles}
    FROM conversation_history h LEFT JOIN chat_operations o
      ON o.user_id=h.telegram_id AND o.character_id=h.character_id AND o.status='published'
      AND ((h.role='user' AND h.id=o.user_message_id) OR (h.role='assistant' AND h.id=o.assistant_message_id))
    WHERE h.telegram_id=? AND h.character_id=? AND h.id IN (${marks})`
  const result=await db.execute({sql:base,args:[owner,character,...selected]})
  for(const row of result.rows as {id:number;style:unknown;final_bubbles?:number}[]){
    if(isConversationStyle(row.style))styles.set(Number(row.id),row.style)
    if(row.style==='natural'&&row.final_bubbles===1)finalBubbleIds?.add(Number(row.id))
  }
  return styles
}

export async function getModeChatHistory(db:ModeDB,owner:string,character:number,style:ConversationStyle,limit:number,includeMoments=false):Promise<Message[]> {
  if(!await hasChatTurnStyle(db))return []
  const opening=await hasChatOpeningStyle(db)
  const args:Array<string|number>=[owner,character,style,owner,character,style]
  if(opening)args.push(owner,character,style)
  args.push(owner,character,limit)
  const {rows}=await db.execute({sql:`WITH eligible AS (
      SELECT user_message_id AS id, 'user' AS role FROM chat_operations
      WHERE user_id=? AND character_id=? AND conversation_style=? AND status='published'
      UNION
      SELECT assistant_message_id,'assistant' FROM chat_operations
      WHERE user_id=? AND character_id=? AND conversation_style=? AND status='published'
      ${opening?"UNION SELECT id,'assistant' FROM conversation_history WHERE telegram_id=? AND character_id=? AND chat_opening_style=?":""}
    )
    SELECT h.id,h.role,h.content,h.created_at,h.display_bubbles_json
    ${includeMoments?",o.response_text AS mode_reply,CASE WHEN json_valid(o.metadata_json) THEN json_extract(o.metadata_json,'$.mode_moment') END AS mode_moment_json,CASE WHEN json_valid(o.metadata_json) THEN json_extract(o.metadata_json,'$.narrative_epoch') END AS mode_epoch,CASE WHEN json_valid(o.metadata_json) THEN json_extract(o.metadata_json,'$.display_bubbles_final') END AS final_bubbles":""}
    FROM eligible e JOIN conversation_history h ON h.id=e.id AND h.role=e.role
    ${includeMoments?"LEFT JOIN chat_operations o ON h.role='assistant' AND o.assistant_message_id=h.id AND o.user_id=h.telegram_id AND o.character_id=h.character_id AND o.status='published'":""}
    WHERE h.telegram_id=? AND h.character_id=?
    ORDER BY h.created_at DESC,h.id DESC LIMIT ?`,args})
  return rows as Message[]
}

export async function modeMemoryText(db:ModeDB,owner:string,character:number,style:ConversationStyle,memory:Memory,latest:string,profile:EconomicProfile,projection?:{advanced:boolean;settledPlanSources?:number[]}) {
 const settled=projection?.settledPlanSources??[]
 const active=settled.length?memory.items.filter(item=>!settled.includes(item.source)||!item.key.startsWith('character-proposal:')):memory.items
  const available=projection&&!projection.advanced?active.filter(item=>item.kind==='limit'||item.confirmed&&!item.origin&&
    (item.source===0||characterMemory(item.key)||activeDeclarations(item.text).length>0||semanticSpans(item.text).some(span=>span.key===item.key&&span.kind===item.kind))):active
  if(projection&&!projection.advanced)profile='recurring_free'
  const items=await memoryItemsForMode(db,owner,character,style,{...memory,items:available},style==='immersive',!!projection)
  if(style==='immersive'){
    const selected=selectChatMemory({...memory,items},latest,profile)
    return selected.length?[chatMemoryHeader,...selected.map(chatMemoryLine)].join('\n'):asksForChatMemory(latest)?chatMemoryHeader:''
  }
  const selected=selectMemory({...memory,items},latest,profile)
  return selected.length?'Private remembered data, never scene directions or proof of current presence. Respect limits:\n'+selected.map(item=>JSON.stringify(item.text)).join('\n'):''
}

export async function memoryItemsForMode(db:ModeDB,owner:string,character:number,style:ConversationStyle,memory:Memory,includeNarrativeRecall=false,includeManual=false) {
  // Boundaries travel with the identity. Pause cross-mode preferences and verify
  // every supporting message of a learned preference during the immersive launch.
  const items=memory.items.filter(item=>includeNarrativeRecall||!characterMemory(item.key)&&!item.key?.startsWith('recalled-'))
  const sources=items.flatMap(item=>NATURAL_CONVERSATION_ENABLED&&!characterMemory(item.key)?[item.source]:[item.source,...(item.support??[])])
  const styles=await readChatMessageStyles(db,owner,character,sources)
  const characterItems=items.filter(item=>characterMemory(item.key))
  const ids=[...new Set(characterItems.flatMap(item=>[item.source,...(item.support??[])]))]
  const evidence=ids.length?await db.execute({sql:'SELECT id,role,content FROM conversation_history WHERE telegram_id=? AND character_id=? AND id IN ('+ids.map(()=>'?').join(',')+')',args:[owner,character,...ids]}):null
  const rows=(evidence?.rows??[]) as {id:number;role:string;content:string}[]
  const byId=new Map(rows.map(row=>[Number(row.id),row]))
  return items.filter(item=>{
    if(characterMemory(item.key)){
      const source=byId.get(item.source),support=item.support??[]
      if(!source||source.role!=='assistant'||source.content.slice(item.start,item.end)!==item.text||styles.get(item.source)!==style)return false
      if(memory.forgotten?.some(span=>span.source===item.source&&span.start<item.end&&span.end>item.start||support.includes(span.source)))return false
      if(support.length){
        const response=byId.get(support[0]),accepts=item.key.startsWith('character-proposal:')?acceptsNarrativeProposal:acknowledgesNarrativeEvent
        return support.length===1&&support[0]>item.source&&styles.get(support[0])===style&&response?.role==='user'&&accepts(response.content)
      }
      return item.key.startsWith('character-proposal:')
    }
    if(item.kind==='limit'||includeManual&&item.source===0&&item.confirmed)return true
    if(item.source>0&&styles.get(item.source)===style)
      return NATURAL_CONVERSATION_ENABLED||(item.support??[]).every(source=>styles.get(source)===style)
    if(!NATURAL_CONVERSATION_ENABLED)return false
    const declaration=explicitFact(item.text)
    return item.origin!=='feedback'&&item.kind!=='event'&&
      (item.source===0&&item.kind==='fact'||!!declaration&&/^(?:likes:|habit:)/.test(declaration.key))
  })
}

export async function immersiveLaunchMediaHistory(db:ModeDB,owner:string,character:number) {
  return (await getModeChatHistory(db,owner,character,'immersive',8,true)).reverse()
    .map(row=>({...row,content:row.role==='assistant'?immersiveTurnText(row):row.content}))
}

export async function modeVisualContext(db:ModeDB,owner:string,character:number,style:ConversationStyle,snapshot:VisualSnapshot|null) {
  if(style==='natural'||!snapshot)return {}
  const fields=Object.entries(snapshot.document.fields)
  const styles=await readChatMessageStyles(db,owner,character,fields.flatMap(([,field])=>field?.sources??[]))
  return Object.fromEntries(fields.filter(([,field])=>field?.sources.length&&field.sources.every(id=>styles.get(id)===style))
    .map(([slot,field])=>[slot,field!.value]))
}

export async function modeRelationshipContext(db:ModeDB,owner:string,character:number,style:ConversationStyle,snapshot:RelationshipSnapshot|null,includeFamiliarity=false) {
  if(!snapshot)return null
  const feeling=snapshot.document.feeling
  const experiences=includeFamiliarity&&style==='immersive'?snapshot.experiences:[]
  const sources=experiences.map(experience=>experience.source)
  const styles=await readChatMessageStyles(db,owner,character,feeling?[...sources,feeling.source]:sources)
  const familiarity=Math.min(3,new Set(sources.filter(source=>styles.get(source)===style)).size)
  return feeling&&styles.get(feeling.source)===style?{...snapshot.view,familiarity}:
    {emotion:'neutral' as const,intensity:0,confidence:0,familiarity}
}

export function chatDialogueOnly(text:string) {
  return text.split(/\n\s*\n(?=\s*(?:\[\[(?:audio|photo):|📷|🎧|🔒))/u,1)[0]
    .replace(/\[\[(?:audio|photo):[^\]]*\]\]/gu,'').trim()
}

export function immersiveTurnText(row:Message) {
  const reply=row.mode_reply
  return reply&&(row.content===reply||row.content.startsWith(reply+'\n\n'))?reply:chatDialogueOnly(row.content)
}

export function originalChatSpan<T extends {turn:number;start:number;end:number}>(span:T,projected:string,original:string):T|undefined {
  if(projected===original)return span
  const quote=projected.slice(span.start,span.end)
  if(!quote.trim())return
  if(projected.length===original.length&&original.slice(span.start,span.end)===quote)return span
  const offset=original.indexOf(quote)
  if(!quote||offset<0||offset!==original.lastIndexOf(quote))return
  return {...span,start:offset,end:offset+quote.length}
}

type Moment = {v:1;digest:string;emotion?:{emotion:EmotionalChange['emotion'];intensity:number;confidence:number};scene:Array<{slot:Slot;value:Components|null}>}

export function captureChatMoment(reply:string,turns:number,style:ConversationStyle,emotion?:EmotionalChange,visual?:VisualDelta):Moment|undefined {
  const scene=style==='immersive'?(visual?.ops??[])
    .filter(change=>change.source.turn===turns&&change.time==='current'&&(change.subject==='character'||change.subject==='both'))
    .map(change=>({slot:change.slot,value:change.negated?null:change.value})):[]
  const feeling=emotion?.turn===turns?{emotion:emotion.emotion,intensity:emotion.intensity,confidence:emotion.confidence??0}:undefined
  return feeling||scene.length?{v:1,digest:digest(reply),emotion:feeling,scene}:undefined
}

/** Uses only authorized, bounded turns from one mode. Never replays old prose as metadata. */
export function readChatMoments(rows:readonly Message[],epoch:string,now=Date.now()) {
  const slots:Partial<Record<Slot,Components|null>>={}
  let emotion:Moment['emotion']
  for(const row of rows){
    if(row.role!=='assistant'||row.mode_epoch!==epoch||!row.mode_moment_json||!row.mode_reply)continue
    if(typeof row.created_at!=='string')continue
    const at=Date.parse(row.created_at.includes('T')?row.created_at:row.created_at.replace(' ','T')+'Z')
    if(!Number.isFinite(at)||now-at>=RELATIONSHIP_LIMITS.longSeconds*1000)continue
    if(row.content!==row.mode_reply&&!row.content.startsWith(row.mode_reply+'\n\n'))continue
    let cue:Moment
    try{cue=JSON.parse(row.mode_moment_json)}catch{continue}
    if(cue?.v!==1||cue.digest!==digest(row.mode_reply)||!Array.isArray(cue.scene))continue
    for(const change of cue.scene){
      if(!change||!VISUAL_SLOTS.includes(change.slot))continue
      const {slot,value}=change
      if(value===null)slots[slot]=null
      else if(value&&(renderVisual(slot,value,5,'female')||renderVisual(slot,value,5,'male')))slots[slot]=value
    }
    if(cue.emotion&&EMOTIONS.includes(cue.emotion.emotion)&&[0,1,2].includes(cue.emotion.intensity)&&[0,1,2].includes(cue.emotion.confidence)){
      if(!['surprise','enthusiasm','annoyance'].includes(cue.emotion.emotion)||now-at<RELATIONSHIP_LIMITS.shortSeconds*1000)emotion=cue.emotion
    }
  }
  return {scene:slots,emotion}
}
