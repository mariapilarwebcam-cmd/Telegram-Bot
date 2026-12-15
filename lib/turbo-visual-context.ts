import {readRelationship} from './relationship-context'
import {loadVisualPresentation} from './visual-context-state'
import {createHash} from 'node:crypto'
import {CHARACTER_PERSONALITIES} from '@/lib/character-personalities'
import {validatedPresentation} from '@/lib/character-image-composition'
import {resolveContentPolicy} from '@/lib/content-policy'
import {NARRATIVE_MEMORY_ENABLED,sensitive} from '@/lib/narrative-memory-policy'
import {hasActiveMemoryVip} from './acquired-messages'
import {readMemory,readMemoryPrivacy,filterRecentMemory,type SQL} from '@/lib/narrative-memory'
import {ARM_SELFIE,MIRROR_SELFIE,naturalActivity,naturalCasualCamera,naturalClothing} from './natural-photo-composition'
import {NATURAL_CONVERSATION_ENABLED,type ConversationStyle} from './conversation-style'
import {immersiveLaunchMediaHistory,memoryItemsForMode,modeRelationshipContext} from './chat-mode-context'
import {immersiveStage} from './immersive-progression'
export type VisualFields=Partial<Record<'scene'|'pose'|'expression'|'clothing'|'hairstyle'|'lighting'|'camera',string>>
const tables:Record<keyof VisualFields,readonly (readonly [string,string])[]>={
 scene:[['sunset_beach','sunset beach with the sea in the background'],['kitchen_intimacy|cocina|kitchen|cooking','kitchen interior'],['post_workout|gym|gimnasio|workout','gym interior'],['garden|jardin','green garden with flowers'],['park|parque','green park with trees'],['bedroom|habitacion|dormitorio','bedroom interior'],['bathroom|bano','bathroom interior'],['tropical beach|playa tropical','tropical beach beside the sea'],['beach|playa','beach beside the sea'],['forest|bosque|hiking|senderismo','forest trail'],['library|biblioteca|reading|leer','library with bookshelves'],['observatory|observatorio','observatory terrace'],['waterfall|cascada','waterfall in a natural landscape'],['museum|museo','museum gallery'],['cafe|cafeteria','cafe interior'],['music studio|jazz|rock','music studio'],['studio|estudio','portrait studio'],['rooftop|azotea','rooftop terrace'],['city|ciudad|street|calle','city street'],['mountain|montana','mountain landscape'],['lake|lago','lakeside'],['office|oficina','office interior'],['restaurant|restaurante','restaurant interior'],['balcony|balcon','balcony'],['castle|castillo','castle courtyard']],
 pose:[['seated|sitting|sentad[oa]','seated comfortably'],['standing|de pie','standing naturally'],['walking|caminando','walking at an easy pace'],['leaning|apoyad[oa]','leaning lightly against a nearby surface'],['turning|girando','turning gently toward the camera'],['arms crossed|brazos cruzados','arms loosely crossed'],['hands in pockets|manos en bolsillos','hands resting in pockets'],['looking away|mirando a otro','looking to one side']],
 expression:[['smiling|smile|sonrisa|sonriendo','gentle smile'],['laughing|riendo','lighthearted laughing expression'],['serious|seri[oa]','composed serious expression'],['thoughtful|pensativ[oa]','thoughtful expression'],['sad|triste','subdued reflective expression'],['happy|feliz|alegre','bright pleased expression'],['angry|enojad[oa]|enfadad[oa]','firm restrained expression'],['calm|tranquil[oa]|relaxed|relajad[oa]','calm expression'],['shy|timid[oa]','shy slight smile'],['confident|segur[oa]','quietly confident expression']],
 clothing:[['(?:two[- ]piece (?:swimsuit|bathing suit)|(?:swimsuit|bathing suit|traje de bano|banador) (?:de )?(?:two[- ]piece|dos piezas)|bikini|biquini)','opaque two-piece swimsuit'],['(?:one[- ]piece (?:swimsuit|bathing suit)|(?:swimsuit|bathing suit|traje de bano|banador) (?:de )?(?:one[- ]piece|una pieza|una sola pieza)|banador entero)','opaque one-piece swimsuit'],['board shorts|boardshorts|swim shorts|swimming shorts|swim trunks|pantalon(?:es)? (?:corto(?:s)? )?de bano|bermudas (?:de bano|de playa)','opaque swim shorts'],['swimsuit|bathing suit|swimwear|banador|traje de bano','opaque swimsuit'],['white (?:casual )?(?:t-shirt|tee)|camiseta blanca','opaque white casual t-shirt'],['t-shirt|tee|camiseta','opaque casual t-shirt'],['blue (?:denim )?jeans|vaqueros azules','blue denim jeans'],['jumpsuit|mono','opaque jumpsuit'],['blouse|blusa','opaque blouse'],['dress|vestido','opaque dress'],['jacket|chaqueta','casual jacket'],['sweater|jersey|sueter','opaque sweater'],['(?<!t-)shirt|camisa','opaque shirt'],['trousers|pantalones','trousers'],['jeans|vaqueros','denim jeans'],['skirt|falda','opaque skirt'],['hoodie|sudadera','casual hoodie'],['robe|bata','opaque robe'],['suit|traje','tailored suit'],['coat|abrigo','coat'],['lingerie|lenceria','lingerie with opaque intimate panels'],['corset','corset with opaque intimate panels'],['bralette|bra|sujetador','bra with opaque coverage'],['briefs|underwear','underwear with opaque intimate coverage']],
 hairstyle:[['ponytail|coleta','hair arranged in a ponytail'],['braid|trenza','hair arranged in braids'],['loose hair|pelo suelto','hair worn loose'],['hair bun|mono de pelo','hair arranged in a bun']],
 lighting:[['sunny afternoon|tarde soleada','sunny afternoon light'],['daylight|luz natural|sunny|soleado','natural daylight'],['sunset|atardecer','warm evening light'],['moonlight|luz de luna','soft moonlight'],['studio lighting|luz de estudio','soft studio lighting'],['dawn|amanecer','soft dawn light'],['overcast|nublado','diffused overcast daylight'],['candlelight|velas','warm candlelight']],
 camera:[['waist.up|waist up|cintura','medium shot from the waist up'],['close.up|primer plano','close-up portrait'],['wide shot|plano general','wide shot'],['full.body|cuerpo entero','full-length portrait'],['three.quarter|tres cuartos','three-quarter camera angle'],['side profile|perfil','side-profile framing'],['eye.level|altura de los ojos','eye-level framing']]
}

// Garment recognition consumes matched spans: "shirt" cannot match a t-shirt again.
function clothingDescription(value:string,level:number):string|undefined{
 const found:string[]=[]
 const clauses=value.split(/\band\b|\by\b|[,;]/)
 for(const clause of clauses){
  let remaining=clause
  const loose=/\b(loose(?:-fitting)?|oversized|baggy|holgad[oa]|ampli[oa])\b/.test(clause)
  const fitted=!loose&&/\b(fitted|form-fitting|tight-fitting|tight|entallad[oa]|ajustad[oa])\b/.test(clause)
  for(const [pattern,description] of tables.clothing){
   const regex=new RegExp('\\b(?:'+pattern+')\\b','g')
   if(!regex.test(remaining))continue
   remaining=remaining.replace(regex,' ')
   // Swimwear follows the existing intimate-clothing ceiling; bilingual aliases cannot bypass it.
   if(level<=3&&/swimsuit|swim shorts/.test(description))continue
   let garment=description
   if(garment==='opaque swimsuit'){if(/\b(two[- ]piece|dos piezas)\b/.test(clause))garment='opaque two-piece swimsuit';else if(/\b(one[- ]piece|una (?:sola )?pieza|entero)\b/.test(clause))garment='opaque one-piece swimsuit'}
   const colors:Record<string,string>={white:'white',blanco:'white',blanca:'white',blue:'blue',azul:'blue',azules:'blue',black:'black',negro:'black',negra:'black',red:'red',rojo:'red',roja:'red',green:'green',verde:'green',pink:'pink',rosa:'pink',purple:'purple',morado:'purple',morada:'purple',beige:'beige',navy:'navy',grey:'grey',gray:'gray',gris:'gray'}
   const color=clause.split(/[^a-z]+/).map(word=>colors[word]).find(Boolean)
   if(color&&!new RegExp('\\b'+color+'\\b').test(garment))garment=color+' '+garment
   if(/\b(lace|encaje)\b/.test(clause)&&!/\blace\b/.test(garment))garment='lace '+garment
   if(/\b(high-waisted|high waisted|tiro alto|cintura alta)\b/.test(clause)&&/\b(jeans|trousers|skirt)\b/.test(garment))garment='high-waisted '+garment
   // Compose only validated literals, never copy an untrusted descriptive span.
   for(const [pattern,literal] of [['striped|a rayas','striped'],['floral|de flores','floral'],['polka[- ]dot|de lunares','polka-dot'],['halter','halter-neck'],['sporty|deportivo|deportiva','sporty']] as const)if(new RegExp('\\b(?:'+pattern+')\\b').test(clause))garment=literal+' '+garment
   if(loose)garment='loose-fitting '+garment
   else if(fitted)garment='fitted '+garment
   found.push(garment)
  }
 }
 if(!found.length&&/\b(loose(?:-fitting)?|oversized|baggy|holgad[oa])\b/.test(value))return 'loose-fitting opaque casual top and trousers'
 return found.length?[...new Set(found)].slice(0,3).join(' and '):undefined
}

const normal=(s:string)=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
export function visualFields(text:string,level:number,outfitSelected=false,natural=false):VisualFields{
 // Exact approved alias avoids the legacy validator's lora-substring rejection of floral.
 const safe=validatedPresentation(text.replace(/\bfloral\b/gi,'de flores'),level,outfitSelected),value=normal(safe.detail??'')
 const fields:VisualFields={}
 for(const [slot,entries] of Object.entries(tables) as [keyof VisualFields,typeof tables.scene][])for(const [pattern,description] of entries){
  if(slot!=='clothing'&&new RegExp('\\b(?:'+pattern+')\\b').test(value)){fields[slot]=description;break}
 }
 // Multiple explicitly requested garments may compose a single outfit; no body or identity text survives.
 if(!outfitSelected){const clothing=clothingDescription(value,level);if(clothing)fields.clothing=clothing}
 if(natural){
  if(!fields.scene&&/\b(?:coffee|tomando cafe|bebiendo cafe)\b/.test(value))fields.scene='cafe interior'
  if((!fields.scene||fields.scene==='library with bookshelves'&&!/\b(library|biblioteca)\b/.test(value))&&/\b(living room|reading on (?:a |the )?sofa|sala de estar|leyendo en (?:el )?sofa)\b/.test(value))fields.scene='living room interior with a sofa'
  if(/\b(mirror selfie|selfie (?:in the mirror|en el espejo|frente al espejo))\b/.test(value))fields.camera=MIRROR_SELFIE
  else if(!fields.camera&&/\bselfie\b/.test(value))fields.camera=ARM_SELFIE
  else if(!fields.camera&&/\b(slightly elevated angle|camera slightly above|angulo ligeramente elevado)\b/.test(value))fields.camera='handheld smartphone photo from slightly above, casual framing'
 }
 if(/\b(elegant pose|graceful pose|pose elegante)\b/.test(value))fields.pose='elegant graceful pose'
 if(level>=4&&/\b(sensual pose|pose sensual)\b/.test(value))fields.pose='elegant sensual non-explicit pose'
 return fields
}
function merge(target:VisualFields,source:VisualFields){for(const [k,v] of Object.entries(source))if(!target[k as keyof VisualFields])target[k as keyof VisualFields]=v}
function variant(key:string,options:readonly string[]){return options[parseInt(createHash('sha256').update(key).digest('hex').slice(0,8),16)%options.length]}
export function resolveVisualPresentation(input:{characterKey:string;photoStyle?:ConversationStyle;level:number;hint?:string;conversationHint?:string;contextTurns?:readonly {role:string;content:string}[];mood?:string;preferences?:readonly string[];memoryPresentation?:VisualFields;memoryExclusions?:VisualFields;privacyScope?:string;semanticFields?:VisualFields;semantic?:boolean;semanticScope?:string;gender?:string;outfitSelected?:boolean;isGiftPhoto?:boolean;isFantasyPass?:boolean;recentPresentation?:readonly Readonly<Record<string,string>>[]}){
 const natural=input.photoStyle==='natural'
 const fields=visualFields(input.hint??'',input.level,input.outfitSelected,natural)
 const explicit=new Set(Object.keys(fields))
 merge(fields,input.semanticFields??{})
 const current:VisualFields={}
 // Newest user evidence per slot, never assistant-invented events.
 const turns=input.contextTurns?.filter(t=>t.role==='user').map(t=>t.content)??(input.conversationHint?[input.conversationHint]:[])
 if(!input.semantic)for(const text of [...turns].reverse().slice(0,8))merge(current,visualFields(text,input.level,input.outfitSelected,natural))
 merge(fields,current)
 const noSmile=/\b(no smiling|no smile|without smiling|sin sonrisa|sin sonreir|do not smile|don't smile)\b/.test(normal(input.hint?.trim()||turns.at(-1)||''))
 if(noSmile&&!explicit.has('expression'))fields.expression='composed serious expression'
 const excluded:VisualFields={}
 for(const clause of (input.hint?.trim()||turns.at(-1)||'').split(/[,;.]/)){const m=/^(?:\s*)(?:no |sin |avoid |evita |not |without |i dislike photos in |no me gustan las fotos en )(.+)$/i.exec(clause);if(m)Object.assign(excluded,visualFields(m[1],input.level,input.outfitSelected,natural))}
 for(const [k,v] of Object.entries(excluded))if(!explicit.has(k)&&fields[k as keyof VisualFields]?.includes(v))delete fields[k as keyof VisualFields]
 if(input.memoryExclusions)for(const [k,v] of Object.entries(input.memoryExclusions)){if(k in tables&&tables[k as keyof VisualFields].some(([,description])=>description===v)){if(fields[k as keyof VisualFields]?.includes(v)&&explicit.has(k))throw Error('visual_limit_conflict');excluded[k as keyof VisualFields]=v;if(fields[k as keyof VisualFields]?.includes(v))delete fields[k as keyof VisualFields]}}
 const beforeLower=new Set(Object.keys(fields))
 const records=CHARACTER_PERSONALITIES
 if(!Object.hasOwn(records,input.characterKey))throw Error('personality_character_unavailable')
 const editorial=normal(records[input.characterKey].en.identity),key=input.characterKey+'|'+JSON.stringify(fields)+'|'+(input.mood??'')+'|'+input.level+'|'+createHash('sha256').update(turns.join('|')).digest('hex')
 const previous=input.recentPresentation??[]
 const pick=(slot:keyof VisualFields,options:readonly string[])=>{
  if(!previous.length)return variant(key,options)
  const scores=options.map(option=>previous.reduce((score,entry,i)=>score+(entry[slot]===option?(i===0?previous.length+1:1):0),0))
  const lowest=Math.min(...scores)
  return variant(key+'|'+slot,options.filter((_option,i)=>scores[i]===lowest))
 }
 // Confirmed consented memory supplies only whitelisted visual slots, below current context/personality.
 if(input.memoryPresentation){const permitted:VisualFields={};for(const [k,v] of Object.entries(input.memoryPresentation)){if(k in tables&&tables[k as keyof VisualFields].some(([,description])=>description===v))permitted[k as keyof VisualFields]=v}merge(fields,permitted)}
 const prefix='turbo:'+input.characterKey+':'
 for(const p of input.preferences??[])if(p.startsWith(prefix)){merge(fields,visualFields(p.slice(prefix.length).replace(/_/g,' '),input.level,input.outfitSelected))}
 const defaultScene=()=>input.isFantasyPass?pick('scene',['castle courtyard','woodland clearing']):
  pick('scene',[(natural?'green garden with flowers':'uncluttered portrait background'),'quiet terrace','green park with trees'].filter(scene=>scene!==excluded.scene))
 const naturalScene=natural?(fields.scene??defaultScene()):undefined
 if(natural&&!input.isFantasyPass&&!fields.scene&&!fields.camera&&!fields.pose&&
    pick('camera',[ARM_SELFIE,naturalCasualCamera(naturalScene),'handheld smartphone snapshot at eye level, casual medium framing'])===ARM_SELFIE){
  fields.camera=ARM_SELFIE
  fields.pose='holding the phone at arm length, shoulders relaxed'
 }
 const activity=natural&&!input.isFantasyPass&&fields.camera!==ARM_SELFIE&&fields.camera!==MIRROR_SELFIE?naturalActivity(naturalScene):undefined
 const compatiblePose=!fields.pose||fields.pose===activity?.basePose&&!input.semanticFields?.pose&&!input.memoryPresentation?.pose
 if(activity&&compatiblePose&&(!excluded.pose||activity.basePose!==excluded.pose)){
  fields.pose=activity.pose
  if(!fields.camera)fields.camera=activity.camera
  if(!fields.expression&&!input.mood)fields.expression=activity.expression
  if(!fields.lighting&&!/moon|night|noche/.test(normal(turns.at(-1)??'')))fields.lighting=activity.lighting
 }
 if(natural&&fields.camera===MIRROR_SELFIE&&!fields.pose)fields.pose='standing at the mirror, looking at the phone screen'
 if(!fields.expression){
  const mood=normal(input.mood??'')
  fields.expression=/vulnerable|sad|triste/.test(mood)?'subdued reflective expression':/argument|angry/.test(mood)?'firm restrained expression':/laugh|happy/.test(mood)?'lighthearted smile':input.isGiftPhoto?'appreciative smile':
   input.photoStyle==='immersive'?pick('expression',immersiveStage(input.level).portrait[/reserved|quiet|stoic|restrained/.test(editorial)?1:0]):
   /reserved|quiet|stoic|restrained/.test(editorial)?pick('expression',['composed thoughtful expression','subtle attentive expression']):
   /playful|teasing|jokes|humor/.test(editorial)?pick('expression',['slight playful smile','warm amused expression']):
   pick('expression',['gentle attentive expression','quietly confident expression','thoughtful expression'])
 }
 if(!fields.pose)fields.pose=pick('pose',['standing naturally','seated comfortably','turning gently to one side'].filter(v=>v!==excluded.pose))
 if(!fields.clothing&&!input.outfitSelected){
  const sensual=input.level>=4&&!/vulnerable|sad|triste|argument|angry/.test(normal(input.mood??''))&&/sensual|lingerie|lenceria|boudoir|intimate|intimidad|romantic_tender|sensual_slow_burn/.test(normal((input.hint??'')+' '+(turns.at(-1)??'')+' '+(input.mood??'')))
  const male=input.gender==='male'||!input.gender&&input.characterKey.startsWith('male_')
  const conventional=male?['flattering fitted opaque shirt and tailored trousers','fitted opaque polo shirt and denim jeans','fitted opaque sweater and tailored trousers']:['flattering fitted opaque blouse and skirt','fitted opaque casual top and denim jeans','fitted opaque sweater and trousers']
  const intimate=male?['fitted silk shirt and tailored trousers','fitted opaque briefs and silk robe','fitted opaque lounge shorts']:['fitted evening dress','lace lingerie with opaque intimate panels','fitted lace top with opaque intimate coverage and skirt']
  fields.clothing=pick('clothing',sensual?intimate:natural&&!input.isFantasyPass?naturalClothing(input.characterKey,naturalScene):conventional)
  if(natural&&input.characterKey==='female_singer'&&!fields.hairstyle&&naturalScene==='green park with trees')fields.hairstyle=pick('hairstyle',['hair worn loose','hair arranged in a ponytail'])
 }
 for(const [k,v] of Object.entries(excluded))if(!explicit.has(k)&&fields[k as keyof VisualFields]?.includes(v))delete fields[k as keyof VisualFields]
 if(noSmile&&!explicit.has('expression'))fields.expression='composed serious expression'
 const sourceScene=fields.scene
 if(!fields.scene)fields.scene=naturalScene??defaultScene()
 if(!fields.lighting)fields.lighting=/moon|night|noche/.test(normal(turns.at(-1)??''))?
  pick('lighting',previous.length?['soft evening light','soft evening light with gentle side illumination']:['soft evening light']):
  pick('lighting',['natural daylight','diffused soft light','gentle side lighting'])
 if(!fields.pose)fields.pose=pick('pose',['standing naturally','seated comfortably','turning gently to one side'].filter(v=>v!==excluded.pose))
 if(!fields.camera)fields.camera=pick('camera',input.photoStyle==='natural'?[
  'handheld smartphone snapshot at eye level, casual medium framing',
  naturalCasualCamera(fields.scene),
  ARM_SELFIE,
 ]:['medium shot from the waist up','three-quarter portrait framing','eye-level medium portrait',
  ...(previous.length?['close-up portrait','full-length portrait from head to feet, both feet in frame']:[])])
 const memoryUsed=!!input.semanticScope&&Object.keys(input.semanticFields??{}).some(k=>fields[k as keyof VisualFields]===input.semanticFields?.[k as keyof VisualFields])||(!!input.memoryPresentation&&Object.entries(input.memoryPresentation).some(([k,v])=>!beforeLower.has(k)&&fields[k as keyof VisualFields]?.includes(v)))||!!input.memoryExclusions&&Object.keys(input.memoryExclusions).length>0
 if(memoryUsed&&!input.privacyScope&&!input.semanticScope)throw Error('visual_memory_scope_required')
 return {fields,sourceScene,explicitSlots:[...explicit],memoryUsed,privacyScope:memoryUsed?(input.semanticScope??input.privacyScope):undefined}
}
// Image-only acquisition. Shared multimedia/audio loader is deliberately untouched.
export async function loadTurboVisualContext(db:SQL,owner:string,characterId:number,level:number,latestText?:string,gender='female'){

 const rows=!NATURAL_CONVERSATION_ENABLED?await immersiveLaunchMediaHistory(db,owner,characterId):
  (await db.execute({sql:"SELECT h.id,h.role,h.content,c.gender,c.archetype FROM conversation_history h JOIN user_characters c ON c.id=h.character_id AND c.telegram_id=h.telegram_id WHERE h.telegram_id=? AND h.character_id=? AND h.role IN ('user','assistant') ORDER BY h.id DESC LIMIT 8",args:[owner,characterId]})).rows.reverse()
 const advanced=NARRATIVE_MEMORY_ENABLED&&await hasActiveMemoryVip(db,owner)
 const state=advanced?await readMemory(db,owner,characterId):null
 const privacy=advanced?state:NARRATIVE_MEMORY_ENABLED?await readMemoryPrivacy(db,owner,characterId):null
 const allowed=privacy?filterRecentMemory(privacy,rows):rows
 const policy=resolveContentPolicy(level,{latestText,history:allowed,rememberedPreference:state?.enabled?state.memory.pace:undefined})
 const messages:Array<{role:string;content:string}>=allowed.filter((r:any)=>typeof r.content==='string').map((r:any)=>({role:r.role,content:r.content.replace(/https?:\/\/\S+|\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g,'').slice(0,600)}))
 const memoryPresentation:VisualFields={},memoryExclusions:VisualFields={}
 const items=state?.enabled&&!state.memory.paused?(NATURAL_CONVERSATION_ENABLED?state.memory.items:
  await memoryItemsForMode(db,owner,characterId,'immersive',state.memory)):[]
 if(state)for(const item of items)if(item.confirmed&&!sensitive(item.text)){
  // No free memory text goes to the provider. Reuse the existing suppression filter.
  const filtered=filterRecentMemory(state,[{id:item.source,content:item.text}])[0]?.content??''
  // Past facts/events are not a present scene; the semantic chat interpreter may use authorized memory with temporal attribution.
  if(item.kind==='event'||item.kind==='fact')continue
  if(item.kind==='limit'){const negative=/^(?:no (?:photos? in |fotos en )?|avoid |evita |sin )(.+?)[.!]?$/i.exec(filtered.trim());if(negative)Object.assign(memoryExclusions,visualFields(negative[1],policy.effectiveLevel));continue}
  const known=/^(?:me gusta(?:n)?|prefiero|i like|i prefer) (?:el |la |los |las )?(jazz|rock|reading|leer|cooking|cocinar|hiking|senderismo)[.!]?$/i.exec(filtered.trim())
  if(known)merge(memoryPresentation,visualFields(known[1],policy.effectiveLevel))
 }
 const privacyScope=Object.keys(memoryPresentation).length+Object.keys(memoryExclusions).length?createHash('sha256').update('visual-private-v1|'+owner+'|'+characterId).digest('hex'):undefined
 let semantic:{fields:VisualFields;semantic:boolean;privateScope?:string}={fields:{},semantic:true}
 try{semantic=await loadVisualPresentation(db,owner,characterId,policy.effectiveLevel,gender,state,
  NATURAL_CONVERSATION_ENABLED?undefined:'immersive')}catch{/* Invalid or missing state never revives historical keyword guesses. */}
 let relationshipStamp=''
 try{const r=await readRelationship(db,owner,characterId,-1,state);const view=NATURAL_CONVERSATION_ENABLED?r?.view:await modeRelationshipContext(db,owner,characterId,'immersive',r);const e=view?.emotion;const expressions:Record<string,string>={joy:'gentle smile',enthusiasm:'gentle smile',calm:'calm attentive expression',sadness:'subdued reflective expression',concern:'calm attentive expression',annoyance:'serious expression',affection:'appreciative smile',playfulness:'playful smile'};if(r&&e&&e!=='neutral'&&!semantic.fields.expression&&expressions[e]){const who=(NATURAL_CONVERSATION_ENABLED?rows[0]:(await db.execute({sql:'SELECT gender,archetype FROM user_characters WHERE id=? AND telegram_id=?',args:[characterId,owner]})).rows[0]) as any,identity=who?CHARACTER_PERSONALITIES[who.gender+'_'+who.archetype]?.en.identity??'':'';const choices=e==='joy'||e==='enthusiasm'?/reserved|precise|stoic|restrained/i.test(identity)?['confident expression','gentle smile']:/playful|teasing|jokes|humor/i.test(identity)?['playful smile','appreciative smile','gentle smile']:['gentle smile','appreciative smile']:[expressions[e]];semantic.fields.expression=variant(characterId+'|'+r.through+'|'+identity,choices);relationshipStamp=JSON.stringify([r.epoch,r.revision,view]);semantic.privateScope=createHash('sha256').update('relationship-private|'+owner+'|'+characterId).digest('hex')}}catch{/* Optional projection never widens rights. */}
 const memoryStamp=state?createHash('sha256').update(JSON.stringify([state.epoch,state.revision,state.enabled,state.memory])+relationshipStamp).digest('hex'):'none'
 return {messages,policy,memoryPresentation,memoryExclusions,privacyScope,memoryStamp,semanticFields:semantic.fields,semantic:semantic.semantic,semanticScope:semantic.privateScope}
}

// Specific unrepresentable requests stop before admission; generic camera requests remain conservative.
export function assertVisualRequest(hint:string,level:number,outfit=false,photoStyle?:ConversationStyle){
 if(!hint.trim()||/^(?:(?:please|can|could|you|send|show|me|a|an|another|your|photo|picture|selfie|por|favor|puedes|podrias|enviarme|mandarme|enviame|mandame|quiero|ver|una|otra|foto|tuya|de|ti|fotografia)\b|\s|[?!\.\u00bf])+$/.test(normal(hint.trim()))||/^(?:enviame|mandame|quiero|send me|show me|i want)?\s*(?:una?|a|another)?\s*(?:foto|photo|picture|selfie)[.!]?$/i.test(hint.trim()))return
 const descriptions=Object.values(tables).flatMap(entries=>entries.flatMap(([pattern,description])=>[pattern.replace(/\[oa\]/g,'o'),pattern.replace(/\[oa\]/g,'a'),description])).join(' ')
 const words=new Set((descriptions+' white blanco blanca blue azul azules black negro negra red rojo roja green verde pink rosa purple morado morada beige navy grey gray gris lace encaje high waisted tiro alto cintura alta loose fitting oversized baggy holgado holgada amplio amplia fitted form tight entallado entallada ajustado ajustada floral flores striped rayas polka dot lunares halter sporty deportivo deportiva conventional natural sunny afternoon two one piece swim trunks board shorts swimsuit traje bano una dos piezas entero sola wear wearing show send me please can could you a an the at in on beside near by with and of to un una el la los las de del en junto al mar por favor quiero ver enviame mandame foto fotografia picture photo selfie con camiseta banador').split(/[^a-z]+/).filter(Boolean))
 const natural=photoStyle==='natural'
 if(natural)for(const word of 'coffee taking drinking sipping tomando bebiendo mirror espejo frente living room sala estar sofa reading leyendo slightly elevated angle camera above angulo ligeramente elevado'.split(' '))words.add(word)
 if(normal(hint).split(/[^a-z]+/).some(word=>word&&!words.has(word)))throw Error('visual_request_unresolved')
 for(const fragment of hint.split(/[,;]/).filter(f=>f.trim()))if(!Object.keys(visualFields(fragment,level,outfit,natural)).length)throw Error('visual_request_unresolved')
}

export async function assertVisualFresh(db:SQL,owner:string,character:number,level:number,gender:string,expected:{semanticFields?:VisualFields;semanticScope?:string;memoryPresentation?:VisualFields;memoryExclusions?:VisualFields;privacyScope?:string;memoryStamp:string;policy:{effectiveLevel:number}}){
 const current=await loadTurboVisualContext(db,owner,character,level,undefined,gender)
 const contributions=(x:typeof expected)=>({semanticFields:x.semanticFields??{},semanticScope:x.semanticScope??null,memoryPresentation:x.memoryPresentation??{},memoryExclusions:x.memoryExclusions??{},privacyScope:x.privacyScope??null,memoryStamp:x.memoryStamp,effectiveLevel:x.policy.effectiveLevel})
 if(JSON.stringify(contributions(current))!==JSON.stringify(contributions(expected)))throw Error('visual_context_changed')
}
