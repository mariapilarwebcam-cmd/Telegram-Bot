import {safeSource,bytes,normalize} from './narrative-memory-policy'
import {RELATIONSHIP_LIMITS} from './chat-resource-policy'
export {RELATIONSHIP_LIMITS}
export const EMOTIONS=['neutral','joy','curiosity','enthusiasm','surprise','calm','sadness','concern','annoyance','affection','embarrassment','playfulness'] as const
export type Emotion=typeof EMOTIONS[number]
export type EmotionalChange={emotion:Emotion;intensity:number;turn:number;start:number;end:number;confidence?:number}
export function relationshipChange(x:any,turns:readonly {role:string;content:string}[],reply:string):EmotionalChange|undefined{
 if(!Array.isArray(x)||![5,6].includes(x.length))return
 const [code,intensity,turn,start,end,confidence]=x,all=[...turns,{role:'assistant',content:reply}],source=all[turn]
 if(!Number.isInteger(code)||code<0||code>=EMOTIONS.length||!Number.isInteger(intensity)||intensity<0||intensity>2||turn!==turns.length||source?.role!=='assistant'||!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<=start||end>reply.length||end-start>240||confidence!==undefined&&(!Number.isInteger(confidence)||confidence<0||confidence>2))return
 const quote=reply.slice(start,end),text=normalize(quote)
 if(!safeSource(quote)||bytes(quote)>480||!/\b(?:estoy|me siento|me alegra|me preocupa|me emociona|siento|i am|i'm|i feel|i find|i love|i care)\b/.test(text)||/\b(?:no estoy|no me siento|not|was|were|estaba|estuve|ayer|yesterday|tomorrow|manana|si fuera|if i|would|will|buy|compra|paga|pay|saldo|gems?|stars?|vip|dinero)\b/.test(text))return
 return {emotion:EMOTIONS[code],intensity,turn,start,end,...(confidence!==undefined?{confidence}:{})}
}
export function relationshipInstruction(state:{emotion:Emotion;intensity:number;familiarity:number;confidence:number}|null,includeEvidence=true){
 const r=state?[EMOTIONS.indexOf(state.emotion),state.intensity,state.confidence,state.familiarity]:[0,0,0,0]
 const context='\nFiction CHARACTER R='+JSON.stringify(r)+' [mood,intensity,confidence,familiarity]. Past mood is a cue; current dialogue and relationship stage guide conduct. No real suffering, user diagnosis or purchase/absence pressure.'
 return context+(includeEvidence?' V3 optional e=[mood,intensity,replyTurn,start,end,confidence?], changed/new evidence only. mood=neutral,joy,curious,excited,surprised,calm,sad,worried,annoyed,affection,shy,playful(0..11);intensity/confidence=0..2. Omit uncertainty; dialogue first.':'')
}
