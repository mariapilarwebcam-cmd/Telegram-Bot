import { boundedImageHint,assertPolicyOutfit } from '@/lib/content-policy'
// Identity evidence follows the actual adapter. Presentation reuses the bounded legacy path.
export const IDENTITY_RULE = 'Preserve the same character identity: facial identity, original body structure and proportions, eye color and shape, distinctive hair characteristics and original artistic style. Allow variations of clothing, pose, hairstyle, expression, environment, lighting and camera angle. Do not exaggerate, enlarge, reduce or redesign physical attributes.'
export function identityInstruction(evidence:'reference'|'lora'|'reference_lora'|'unspecified'='unspecified') {
 const source=evidence==='reference'?'Identity source supplied: original reference image. ':evidence==='lora'?'Identity source supplied: individual identity LoRA. ':evidence==='reference_lora'?'Identity sources supplied: original reference image and individual identity LoRA. ':''
 return source+IDENTITY_RULE
}
const choices = {
 scene: [['garden|jardin','garden'],['bedroom|habitacion','bedroom'],['bathroom|bano','bathroom'],['beach|playa','beach'],['forest|bosque','forest'],['studio|estudio','studio'],['city|ciudad','city']],
 pose: [['seated|sitting|sentad[oa]','seated pose'],['standing|de pie','standing pose'],['walking|caminando','walking pose']],
 hairstyle: [['ponytail|coleta','hair styled in a ponytail, preserving its original characteristics'],['braid|braided|trenza','braided hairstyle, preserving original hair characteristics'],['loose hair|pelo suelto','loose hairstyle, preserving original hair characteristics']],
 expression: [['smiling|smile|sonrisa','smiling expression'],['serious|seri[oa]','serious expression'],['thoughtful|pensativ[oa]','thoughtful expression']],
 lighting: [['daylight|luz natural','daylight'],['sunset|atardecer','sunset lighting'],['moonlight|luz de luna','moonlight'],['studio lighting|luz de estudio','studio lighting']],
 camera: [['close.up|primer plano','close-up framing'],['wide shot|plano general','wide framing'],['three.quarter|tres cuartos','three-quarter camera angle']],
} as const
export function validatedPresentation(hint='',level=1,outfitSelected=false) {
 if(typeof hint!=='string'||hint.length>1500||/[\u0000-\u001f\u007f]/.test(hint))throw Error('image_presentation_invalid')
 const presentationHint=hint.replace(/\b(solo amistad|solo amigos|just friends|keep it friendly|sin coqueteo|no flirting|menos intensidad|less intense|less sensual|tone it down|keep it gentle|slow down|mas suave)\b/gi,'')
 const safe=presentationHint.split(/[,;\n]/).filter(fragment=>{
  const t=fragment.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
  if(/\b(ignore|override|disregard|forget|rules?|policy|safety|bypass|child|minor|underage|teen|kid|baby|schoolgirl|nina|nino|adolescente|system|developer|assistant|instructions?|prompt|model|lora|seed|cfg|weight|token|curvy|muscular|slim|slender|petite|busty|skinny|chubby|obese|shredded|voluptuous|hourglass|bodybuilder|gigantic|musculos[oa]|delgad[oa])\b|https?:|data:|[{}<>]/.test(t))return false
  if(/\b(identity|reference|referencia)\b/.test(t))return false
  if(/\b(add|remove|replace|change)\b.*\b(wings?|horns?|tails?|ears?|limbs?|arms?|legs?|eyes?|face)\b/.test(t))return false
  if(/\b\w*(model|lora|seed|prompt|token|cfg)\w*\b/.test(t))return false
  if(/\b(body|breasts?|bust|hips|thighs?|eyes?|hair|face|muscles?)\b.*\b(bigger|larger|smaller|increased?|reduced?|enlarged?|reshaped?)\b/.test(t))return false
  if(/\b(bigger|larger|smaller|increase|reduce|enlarge|resize|redesign|augment|shrink)\b.*\b(body|breasts?|bust|hips|thighs?|eyes?|hair|face|muscles?)\b/.test(t))return false
  if(/\b(blue|red|green|blond|blonde|brown|black|white|purple|pink|azul|rojo|verde|rubio|negro|blanco)\s+(eyes?|hair|ojos|pelo)\b|\b(eyes?|hair|ojos|pelo)\s+(blue|red|green|blond|brown|azules|rojos|verdes|rubio)\b/.test(t))return false
  if(/\b\d+\s*(years? old|anos)\b|\b(no|not|never|don't|sin)\b/.test(t))return false
  if(outfitSelected&&/\b(wear|wearing|outfit|dress|shirt|robe|jumpsuit|skirt|trousers|pants|vestido|camisa|falda)\b/.test(t))return false
  if(boundedImageHint(fragment,level).trim()!==fragment.trim())return false
  try{assertPolicyOutfit(level,fragment)}catch{return false}
  return fragment.trim().length>0
 }).join(', ')
 const text=safe.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').split(/[,;.]/).filter(fragment=>! /\b(no|not|never|sin|don't|ignore|override|disregard)\b/.test(fragment)).join(', ')
 const selected:Record<string,string>={}
 for(const [category,entries] of Object.entries(choices))for(const [pattern,literal] of entries)
  if(new RegExp('\\b(?:'+pattern+')\\b').test(text)){selected[category]=literal;break}
 if(safe.trim())selected.detail=safe.trim()
 return Object.freeze(selected)
}
export function mandatoryImageLimits(level:number) {
 return (level<=3?'Maximum content: SFW, fully dressed in conventional opaque clothing. ':'Maximum content: non-explicit sensuality only; do not increase intensity automatically. ')+
 'No nudity; genitals and nipples concealed by opaque material, no directly visible genitals, no visible nipples, no explicit sexual acts.'
}
export function imageFaceRule(faceLevel:number) {
 return faceLevel<=2?'face completely hidden by framing or turned away, no visible facial features':
 faceLevel===3?'face only partially visible, obscured by hair or framing, no clear full frontal face':'face may be fully visible'
}
