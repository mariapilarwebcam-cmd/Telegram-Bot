import type {VisualFields} from './turbo-visual-context'

export const ARM_SELFIE='casual arm-length smartphone selfie, waist-up framing'
export const MIRROR_SELFIE='handheld smartphone mirror selfie, off-center reflection, phone held below the face'
const SIDE_SNAPSHOT='handheld smartphone photo from the side, off-center framing with the everyday surroundings in view'
const HIGH_SNAPSHOT='handheld smartphone photo from slightly above, off-center framing with the activity in view'

const everydayScenes:Record<string,{pose:string;basePose:string;camera:string;expression:string;lighting:string}>={
 'cafe interior':{basePose:'seated comfortably',pose:'seated at a table, lifting a coffee cup and looking toward the window',camera:SIDE_SNAPSHOT,expression:'relaxed expression',lighting:'soft daylight from the cafe window'},
 'quiet terrace':{basePose:'leaning lightly against a nearby surface',pose:'leaning on the terrace railing, looking toward the view',camera:HIGH_SNAPSHOT,expression:'relaxed expression',lighting:'soft daylight across the terrace'},
 'green garden with flowers':{basePose:'leaning lightly against a nearby surface',pose:'leaning toward the flower bed, looking at the flowers',camera:SIDE_SNAPSHOT,expression:'quietly curious expression',lighting:'soft daylight across the garden'},
 'green park with trees':{basePose:'walking at an easy pace',pose:'walking at an easy pace along the path, gaze following the path',camera:SIDE_SNAPSHOT,expression:'quietly attentive expression',lighting:'daylight filtered through the trees'},
 'living room interior with a sofa':{basePose:'seated comfortably',pose:'sitting on the sofa, reading an open book held in both hands',camera:HIGH_SNAPSHOT,expression:'absorbed in the book',lighting:'soft daylight from the living room window'},
 'kitchen interior':{basePose:'standing naturally',pose:'standing at the counter, stirring ingredients in a bowl and looking down at the bowl',camera:HIGH_SNAPSHOT,expression:'focused on the bowl',lighting:'daylight falling across the kitchen counter'},
}

export function naturalActivity(scene:string|undefined){return scene?everydayScenes[scene]:undefined}
export function naturalCasualCamera(scene?:string){
 return scene?.includes('interior')?HIGH_SNAPSHOT:SIDE_SNAPSHOT
}

export function naturalClothing(characterKey:string,scene?:string){
 const home=scene==='kitchen interior'||scene==='living room interior with a sofa'
 const outdoor=scene==='green park with trees'||scene==='forest trail'||scene==='green garden with flowers'
 if(characterKey.startsWith('male_')){
  const details=characterKey==='male_rapper'?' with a plain wristwatch':''
  if(home)return ['opaque oatmeal knit polo and navy drawstring trousers','opaque slate sweatshirt and olive cotton trousers','opaque cream henley and dark joggers']
  return outdoor?['opaque rust overshirt over a cream crewneck and charcoal chinos'+details,'opaque navy zip jacket over a gray polo and stone cargo trousers','opaque forest-green sweatshirt and black tapered trousers']:
   ['opaque charcoal bomber over an ivory knit polo and olive chinos'+details,'opaque burgundy overshirt and dark straight-leg trousers','opaque steel-blue sweater and beige pleated trousers']
 }
 const details=characterKey==='female_singer'?' with small gold stud earrings':''
 if(home)return ['opaque sage knit cardigan over a white blouse and brown trousers','opaque plum crewneck sweater and cream straight-leg trousers','opaque rust blouse and dark wide-leg trousers']
 return outdoor?['opaque olive utility jacket over an ivory top and brown tapered trousers'+details,'opaque terracotta cardigan over a cream blouse and dark midi skirt','opaque navy collared blouse and sand-colored chinos']:
  ['opaque wine-colored wrap blouse and charcoal wide-leg trousers'+details,'opaque teal knit cardigan and brown midi skirt','opaque cream button-front blouse and dark plum trousers']
}
