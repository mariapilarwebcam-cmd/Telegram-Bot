import {visualSceneFromText} from './visual-context-protocol'
import type {NarrativeScene} from './immersive-scene-state'

type Turn = Readonly<{role:string;content:string}>
type Scene = NonNullable<ReturnType<typeof visualSceneFromText>>
const normalize=(text:string)=>text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
const transition=/\b(?:cambiemos de escena|otra escena|salimos (?:del|de la)|dejamos (?:el|la)|ya no estamos|estamos (?:ahora )?en|ahora estamos|llegamos (?:a|al)|vamos (?:a|al)|let.s (?:change scenes|go to|leave)|change scenes|we (?:left|arrived)|we(?:'re| are) (?:now )?(?:in|at)|now we(?:'re| are))\b/
const workplace=/\b(?:hospital|clinica|pacientes?|guardias?|turno (?:de trabajo|nocturno)|oficina|trabajo|consulta|ward|clinic|patients?|shift|office|work|duty)\b/
const pastOrSpeculative=/\b(?:ayer|antes (?:estabamos|fuimos)|yesterday|used to|tal vez|quizas|maybe|if we|si estuvieramos|could we)\b/
const quoted=/"[^"\r\n]*"|\u00ab[^\u00bb\r\n]*\u00bb|\u201c[^\u201d\r\n]*\u201d|\u2018[^\u2019\r\n]*\u2019/g
const invitation=/\b(?:vamos (?:a|al)|y si (?:vamos|nos vamos)|te apetece|te gustaria|shall we|how about|want to|let.s (?:go|head|walk))\b/
const acceptance=/^(?:si|vale|de acuerdo|claro|vamos|me parece bien|me encantaria|yes|sure|okay|ok|let.s go|sounds good|i.d love to)(?:[,.!]?\s+(?:vamos|vale|si|yes|sure|okay|let.s go))?[.!\u00a1!\u00bf?]*$/
// Only old assistant logistics are eligible for suppression. Historical facts and user turns stay intact.
const logistics=/\b(?:debo|tengo que|me toca|he de|necesito|deberia|voy a|i must|i have to|i need to|i should|gotta|i better|back to|volver|regresar)\b/
const presentWork=/\b(?:estoy de guardia|tengo (?:guardia|pacientes)|mi (?:guardia|turno) (?:empieza|comienza)|i.m on (?:duty|call)|i have patients|my shift starts)\b/
const presentLocation=/\b(?:estoy|estamos|sigo|seguimos|i am|i'm|we are|we're|still)\s+(?:ahora\s+|still\s+)?(?:en|at|in)\b/
const departure=/\b(?:me despido|hasta (?:luego|manana)|nos vemos|me voy(?: (?:a casa|ahora|al hospital|a trabajar))?(?=$|[.!?*])|tengo que irme|debo irme|i have to go|i need to go|i (?:must|should) leave|goodbye|see you (?:later|tomorrow))\b/
const negated=/\b(?:no|never|not|nunca|don.t|won.t|sin)\b/
const parts=/\*[^*\r\n]+\*|[^*.!?\r\n]+[.!?]*/g
const plain=(text:string)=>normalize(text.replace(quoted,' ')).trim().replace(/^[\u00bf\u00a1]+/,'')

function currentScene(content:string,previous?:Turn) {
 const text=plain(content)
 const changed=transition.test(text)&&!pastOrSpeculative.test(text)
 if(changed){
  // A departure states where the characters left. It does not establish that place as the destination.
  const clauses=text.split(/[.!?;,]+/)
  const destination=clauses.findLast(clause=>/\b(?:estamos (?:ahora )?en|ahora estamos|llegamos (?:a|al)|vamos (?:a|al)|let.s go to|we arrived|we(?:'re| are) (?:now )?(?:in|at)|now we(?:'re| are))\b/.test(clause)&&!negated.test(clause)&&!pastOrSpeculative.test(clause))
  const location=destination?.replace(/^.*?\b(?:estamos (?:ahora )?en|ahora estamos(?: en)?|llegamos (?:a|al)|vamos (?:a|al)|let.s go to|we arrived(?: at| in)?|we(?:'re| are) (?:now )?(?:in|at)|now we(?:'re| are)(?: in| at)?)\s+/,'')
  return {changed:true,scene:location?visualSceneFromText(location):undefined,work:!!location&&workplace.test(location),accepted:false}
 }
 if(previous?.role==='assistant'&&acceptance.test(text)){
  const proposal=plain(previous.content).split(/[.!?;]+/).map(clause=>clause.trim()).filter(Boolean).at(-1)
  const scene=proposal&&invitation.test(proposal)&&!negated.test(proposal)&&!pastOrSpeculative.test(proposal)&&visualSceneFromText(proposal)
  if(scene)return {changed:true,scene,work:scene==='office interior',accepted:true}
 }
 return null
}

export function projectImmersiveContext(turns:readonly Turn[],durable?:Pick<NarrativeScene,'location'|'departed'>) {
 let anchor:{scene:Scene|undefined;work:boolean;accepted:boolean}|null=null, boundary=-1
 for(let i=0;i<turns.length;i++)if(turns[i].role==='user'){
  const cue=currentScene(turns[i].content,turns[i-1])
  if(cue){anchor=cue;boundary=i}
 }
 const current=plain(turns.at(-1)?.content??'')
 const durablePlace=durable?.location&&visualSceneFromText(durable.location)
 const keepLogistics=durable?.location?workplace.test(normalize(durable.location)):
  durable?.departed?false:boundary===turns.length-1?!!anchor?.work:!!anchor?.work||workplace.test(current)&&!pastOrSpeculative.test(current)
 const messages=turns.map((turn,i)=>{
  if(turn.role!=='assistant')return turn
  const content=turn.content.replace(parts,(span:string)=>{
   const text=normalize(span)
   if(negated.test(text)||pastOrSpeculative.test(text))return span
   const priorScene=visualSceneFromText(text)
   const stalePlace=presentLocation.test(text)&&(!!durablePlace&&!!priorScene&&priorScene!==durablePlace||i<boundary&&
     (priorScene?priorScene!==anchor?.scene:workplace.test(text)&&!anchor?.work))
   const oldWork=workplace.test(text)&&(logistics.test(text)||presentLocation.test(text)||presentWork.test(text))
   if(!stalePlace&&(keepLogistics||!departure.test(text)&&!oldWork))return span
   return ' '.repeat(span.length)
  })
  if(content===turn.content)return turn
  // Keep UTF-16 positions and turn indices. The marker has no valid source span.
  const projected=content.trim()?content:'\u2026'+' '.repeat(Math.max(0,content.length-1))
  // The user may accept a proposal that also included an old obligation. Keep the proposal sentence.
  return i===boundary-1&&anchor?.accepted&&invitation.test(plain(turn.content))&&!invitation.test(plain(projected))?turn:{...turn,content:projected}
 })
 return {messages,boundary,scene:anchor?.scene,sceneOrigin:anchor?(anchor.accepted?'accepted_proposal':'user_transition'):'unconfirmed'}
}
