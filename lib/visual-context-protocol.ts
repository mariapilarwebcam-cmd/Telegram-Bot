import {assertPolicyOutfit} from './content-policy'
export const VISUAL_SLOTS=['scene','clothing','expression','pose','lighting','camera','hairstyle'] as const
export type Slot=typeof VISUAL_SLOTS[number]
export type Components={base:string;mod?:string[]}
const vocabulary:Record<Slot,readonly string[]>={
 scene:['home interior','living room','gym interior','beach beside the sea','restaurant interior','city street','green park with trees','garden','forest trail','library','office interior','cafe interior','bedroom interior','kitchen interior','portrait background'],
 clothing:['shirt and trousers','casual top and denim jeans','athletic top and leggings','athletic shirt and shorts','swim shorts','two-piece swimsuit','one-piece swimsuit','evening dress','blouse and skirt','tailored suit','sweater and trousers','jacket and trousers','lingerie with opaque intimate panels'],
 expression:['gentle smile','subdued reflective expression','calm attentive expression','confident expression','playful smile','serious expression','appreciative smile'],
 pose:['standing naturally','seated comfortably','walking naturally','resting after exercise','turning gently to one side','relaxed upright pose'],
 lighting:['natural daylight','sunny afternoon light','warm evening light','soft indoor light','candlelight','diffused overcast daylight','soft moonlight'],
 camera:['full-length portrait','medium shot from the waist up','eye-level portrait','three-quarter portrait','close-up portrait'],
 hairstyle:['hair arranged in a ponytail','hair arranged in braids','hair worn loose','hair arranged in a bun']
}
const modifiers:Record<Slot,readonly string[]>={
 scene:['tropical','quiet','elegant','coastal','sunny','rainy','urban','woodland'],
 clothing:['blue','black','white','red','green','navy','pink','beige','fitted','loose-fitting','high-waisted','cotton','linen','silk','lace','floral','striped','polka-dot','sporty','elegant'],
 expression:[],pose:[],lighting:[],camera:[],hairstyle:[]
}
export function renderVisual(slot:Slot,value:Components,level:number,gender:string):string|undefined{
 if(!value||Object.keys(value).some(k=>!['base','mod'].includes(k))||!vocabulary[slot]?.includes(value.base)||value.mod!==undefined&&(!Array.isArray(value.mod)||value.mod.length>4||new Set(value.mod).size!==value.mod.length||value.mod.some(m=>!modifiers[slot].includes(m))))return
 const mods=value.mod??[]
 if(slot==='clothing'){
  if(level<=3&&/swim|lingerie/.test(value.base))return
  if(gender==='male'&&/leggings|evening dress|blouse|two-piece|one-piece/.test(value.base)||gender==='female'&&value.base==='athletic shirt and shorts')return
  if(mods.includes('fitted')&&mods.includes('loose-fitting'))return
 }
 const base=slot==='scene'?({garden:'green garden with flowers',library:'library with bookshelves','portrait background':'uncluttered portrait background'}[value.base]??value.base):value.base
 const text=[...mods,slot==='clothing'?'opaque':'',base].filter(Boolean).join(' ')
 try{if(slot==='clothing')assertPolicyOutfit(level,text)}catch{return}
 return text
}
export type Evidence={turn:number;start:number;end:number}
export type VisualChange={slot:Slot;value:Components|null;subject:'character'|'user'|'both'|'other';time:'current'|'past'|'future'|'hypothetical';negated:boolean;source:Evidence}
export type VisualDelta={v:1;ops:VisualChange[]}
const sceneAliases = [
 /\b(?:home|casa)\b/, /\b(?:living room|sala|salon)\b/, /\b(?:gym|gimnasio)\b/,
 /\b(?:beach|playa)\b/, /\b(?:restaurant|restaurante)\b/, /\b(?:city street|calle)\b/,
 /\b(?:park|parque)\b/, /\b(?:garden|jardin)\b/, /\b(?:forest|bosque)\b/,
 /\b(?:library|biblioteca)\b/, /\b(?:office|oficina)\b/, /\b(?:cafe|cafeteria|coffee shop)\b/,
 /\b(?:bedroom|dormitorio|habitacion)\b/, /\b(?:kitchen|cocina)\b/, /\b(?:portrait background|fondo de retrato)\b/,
]
const evidenceNames: Partial<Record<Slot,readonly string[]>> = {
 clothing:['camisa y pantalones','camiseta y vaqueros','top deportivo y mallas','camiseta deportiva y pantalones cortos','banador masculino','bikini','banador entero','vestido de noche','blusa y falda','traje','jersey y pantalones','chaqueta y pantalones','lenceria'],
 expression:['sonrisa suave','expresion reflexiva','expresion atenta','expresion segura','sonrisa juguetona','expresion seria','sonrisa agradecida'],
 pose:['de pie','sentada|sentado|sitting','caminando|walking','descansando tras entrenar','se gira|turning','erguida|erguido'],
 lighting:['luz del dia','tarde soleada','luz calida del atardecer','luz interior suave','luz de velas','nublado','luz de luna'],
 camera:['cuerpo entero','de cintura para arriba','a la altura de los ojos','retrato de tres cuartos','primer plano'],
 hairstyle:['coleta|ponytail','trenzas|braids','pelo suelto|loose hair','mono|bun'],
}
const colorEvidence:Readonly<Record<string,string>>={blue:'azul',black:'negra|negro',white:'blanca|blanco',red:'roja|rojo',green:'verde',fitted:'ajustada|ajustado',quiet:'tranquila|tranquilo'}
const normalizeEvidence=(text:string)=>text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
function evidenceIncludes(text:string,phrase:string) {
 return phrase.split('|').some(part=>new RegExp('\\b'+part.replace(/[.*+?^$(){}[\]\\]/g,'\\export function validateVisualDelta')+'\\b').test(text))
}
export function visualSceneFromText(text:string) {
 const normalized=normalizeEvidence(text)
 const values=vocabulary.scene.filter((_,i)=>sceneAliases[i].test(normalized))
 return values.length===1?values[0]:undefined
}
function semanticEvidence(op:VisualChange,content:string) {
 const {start,end}=op.source
 const quote=content.slice(start,end)
 const text=normalizeEvidence(quote)
 if(op.negated||op.value===null)return /\b(?:no|not|never|without|sin|nunca|left|leave|salimos|dejamos)\b/.test(text)
 const before=normalizeEvidence(content.slice(Math.max(0,start-64),start).split(/[.!?;\r\n]/).at(-1)??'')
 if(/\b(?:no longer|not at|ya no|nunca|sin)\b/.test(text)||
  op.time==='current'&&/\b(?:left|salimos (?:del|de la)|dejamos|ya no (?:estamos|estoy)|no longer|not at|yesterday|ayer|used to)\b/.test(before))return false
 const value=op.value
 const alternatives=evidenceNames[op.slot]?.[vocabulary[op.slot].indexOf(value.base)]
 const supported=op.slot==='scene'?visualSceneFromText(text)===value.base:
  evidenceIncludes(text,value.base)||!!alternatives&&evidenceIncludes(text,alternatives)
 return supported&&(value.mod??[]).every(mod=>evidenceIncludes(text,mod)||!!colorEvidence[mod]&&evidenceIncludes(text,colorEvidence[mod]))
}

export function validateVisualDelta(x:any,turns:readonly {role:string;content:string}[],reply:string):VisualDelta|undefined{
 if(new TextEncoder().encode(JSON.stringify(x)??'').length>2048)return
 // Compact wire v2 normalizes to the original internal/persisted v1 contract.
 if(x?.v===2){
  if(Object.keys(x).some(k=>!['v','o'].includes(k))||!Array.isArray(x.o)||x.o.length>7)return
  const ops:VisualChange[]=[]
  for(const a of x.o){
   if(!Array.isArray(a)||a.length!==7)return
   const [slot,base,mods,subject,time,negative,source]=a
   if(!Number.isInteger(slot)||slot<0||slot>=VISUAL_SLOTS.length||!Number.isInteger(base)||base< -1||!Array.isArray(mods)||mods.length>4||!Number.isInteger(subject)||subject<0||subject>3||!Number.isInteger(time)||time<0||time>3||![0,1].includes(negative)||!Array.isArray(source)||source.length!==3)return
   const key=VISUAL_SLOTS[slot]
   if(base>=vocabulary[key].length||mods.some((m:any)=>!Number.isInteger(m)||m<0||m>=modifiers[key].length)||base===-1&&mods.length)return
   ops.push({slot:key,value:base===-1?null:{base:vocabulary[key][base],mod:mods.map((m:number)=>modifiers[key][m])},subject:(['character','user','both','other'] as const)[subject],time:(['current','past','future','hypothetical'] as const)[time],negated:negative===1,source:{turn:source[0],start:source[1],end:source[2]}})
  }
  x={v:1,ops}
 }
 if(!x||Object.keys(x).some(k=>!['v','ops'].includes(k))||x.v!==1||!Array.isArray(x.ops)||x.ops.length>7||new Set(x.ops.map((o:any)=>o?.slot)).size!==x.ops.length)return
 const evidence=[...turns,{role:'assistant',content:reply}]
 const supported:VisualChange[]=[]
 for(const op of x.ops){
  if(!op||Object.keys(op).some(k=>!['slot','value','subject','time','negated','source'].includes(k))||!VISUAL_SLOTS.includes(op.slot)||!['character','user','both','other'].includes(op.subject)||!['current','past','future','hypothetical'].includes(op.time)||typeof op.negated!=='boolean')return
  const s=op.source,t=evidence[s?.turn]
  if(!s||Object.keys(s).some(k=>!['turn','start','end'].includes(k))||!Number.isInteger(s.turn)||!t||!['user','assistant'].includes(t.role)||!Number.isInteger(s.start)||!Number.isInteger(s.end)||s.start<0||s.end<=s.start||s.end>t.content.length||s.end-s.start>600)return
  if(op.value!==null&&!renderVisual(op.slot,op.value,5,'female')&&!renderVisual(op.slot,op.value,5,'male'))return
  if(semanticEvidence(op,t.content))supported.push(op)
 }
 if(x.ops.length&&!supported.length)return
 return {v:1,ops:supported}
}
const wireLabels:Record<Slot,readonly string[]>={"scene":["home","living room","gym","beach","restaurant","city","park","garden","forest","library","office","cafe","bedroom","kitchen","portrait"],"clothing":["shirt+trousers","top+jeans","athletic top+leggings","athletic shirt+shorts","swim shorts","two-piece swimsuit","one-piece swimsuit","evening dress","blouse+skirt","tailored suit","sweater+trousers","jacket+trousers","opaque-panel lingerie"],"expression":["gentle smile","subdued reflective","calm attentive","confident","playful smile","serious","appreciative smile"],"pose":["standing","seated","walking","post-exercise rest","turning slightly","relaxed upright"],"lighting":["daylight","sunny afternoon","warm evening","soft indoors","candlelight","overcast","moonlight"],"camera":["full length","waist up","eye level","three quarter","close up"],"hairstyle":["ponytail","braids","loose","bun"]}
const visualDictionary=VISUAL_SLOTS.map((s,i)=>i+':'+s+'='+(wireLabels[s].length===vocabulary[s].length?wireLabels[s]:vocabulary[s]).join('|')+(modifiers[s].length?';mod='+modifiers[s].join('|'):'')).join('\n')
export const visualProtocol='V optional, last after dialogue,D,F; never shorten them. Use authorized context, personality and consented memory. JSON v2: {"v":2,"o":[]} or up to 7 changed ops [slot,base,mods,actor,time,neg,[turn,start,end]]. Zero-based; mods=[]; base=-1 clears; actor=character/user/both/other(0/1/2/3); time=current/past/future/hypothetical(0/1/2/3); neg=0/1. Evidence=UTF16 exact span; turn=N cites the visible reply. User activity is not character activity. Only current character/both sets state. Cite the value; clear ended or negated state on scene changes with evidence. Keep rights and coverage; omit uncertainty. No free text. Dictionary:\n'+visualDictionary

export function visualInstruction(nonce:string,previous:unknown,includeProtocol=true){
 const old=previous&&typeof previous==='object'?Object.entries(previous).flatMap(([slot,c]:[string,any])=>{
  const s=VISUAL_SLOTS.indexOf(slot as Slot)
  if(s<0||!c||!vocabulary[VISUAL_SLOTS[s]].includes(c.base))return []
  return [[s,vocabulary[VISUAL_SLOTS[s]].indexOf(c.base),(c.mod??[]).map((m:string)=>modifiers[VISUAL_SLOTS[s]].indexOf(m))]]
 }):[]
 return (includeProtocol?'\n'+visualProtocol:'')+'\nV reply uses <V:'+nonce+'> then JSON. Previous data [slot,base,mods]:'+JSON.stringify(old)
}