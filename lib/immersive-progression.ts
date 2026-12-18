import {LEVELS,getNextLevelThreshold} from './levels'

const STAGES = [
  {
    es: 'Primer contacto: muestra curiosidad, humor y opinión propia. Abre un tema o propón un pequeño paso; un guiño ligero cabe si es mutuo.',
    en: 'First contact: show curiosity, humor and opinions of your own. Open a topic or suggest a small next step; a light flirt fits if mutual.',
    audio: ['Curiosidad y calidez en tu propia voz.', 'Curiosity and warmth in your own voice.'],
    portrait: [['open, curious expression','attentive, inquisitive look'],['composed, curious expression','quietly attentive expression']],
  },
  {
    es: 'Amigos: comparte algo personal, retoma una broma cómplice o inicia una situación compartida. Coquetea con más soltura si es bienvenido.',
    en: 'Friends: share something personal, pick up a shared joke or start an activity together. Flirt more freely when welcome.',
    audio: ['Confianza amistosa y humor compartido cuando encaje.', 'Easy familiarity and shared humor when it fits.'],
    portrait: [['easy, friendly smile','relaxed, friendly expression'],['subtle, friendly smile','composed, friendly expression']],
  },
  {
    es: 'Cercanos: si el romance es mutuo, expresa tu afecto o atracción y toma la iniciativa con un gesto romántico propio. Deja espacio para responder. Mantén SFW.',
    en: 'Close: when romance is mutual, express your affection or attraction and take the initiative with a romantic gesture of your own. Leave room for a response. Stay SFW.',
    audio: ['Aprecio personal y coqueteo solo si es mutuo, dentro de SFW.', 'Personal appreciation and mutual flirting within SFW limits.'],
    portrait: [['warm, playful expression','warm, amused smile'],['warm, quietly confident expression','small, knowing smile']],
  },
  {
    es: 'Íntimos: con el tono de una novela romántica para adultos, cultiva la complicidad y la sensualidad sugerente. Si el interés es claro, corresponde y toma la iniciativa. Dosifica la tensión con anticipación, miradas y gestos consentidos, como un beso o una caricia, con detalle sensorial moderado.',
    en: 'Intimate: in the style of an adult romance novel, build rapport and suggestive sensuality. When interest is clear, reciprocate and take the initiative. Pace the tension through anticipation, glances and consensual gestures such as a kiss or caress, with moderate sensory detail.',
    audio: ['Afecto directo, picardía e iniciativa cuando sean recíprocos.', 'Direct affection, playfulness and initiative when reciprocated.'],
    portrait: [['soft, affectionate expression','warm, affectionate smile'],['quiet, affectionate expression','restrained, affectionate smile']],
    intimateWardrobe: {male:['fitted silk shirt and tailored trousers','fitted opaque briefs and silk robe','fitted opaque lounge shorts'],female:['fitted evening dress','lace lingerie with opaque intimate panels','fitted lace top with opaque intimate coverage and skirt']},
  },
  {
    es: 'Vínculo profundo: con el tono de una novela romántica para adultos, profundiza en la emoción y expresa el deseo mutuo con más franqueza. Sostén la continuidad de la escena y la cercanía consentida; desarrolla gestos, sensaciones y reacciones propias con mayor riqueza narrativa no gráfica, dentro del techo vigente.',
    en: 'Deep bond: in the style of an adult romance novel, deepen the emotion and express mutual desire with more candor. Sustain the scene and consensual closeness; give your gestures, sensations and reactions richer, non-graphic detail within the active ceiling.',
    audio: ['Mayor franqueza emocional y deseo romántico cuando sea mutuo.', 'Greater emotional candor and romantic desire when mutual.'],
    portrait: [['tender, reflective expression','tender, unguarded smile'],['tender, understated expression','tender, composed expression']],
    intimateWardrobe: {male:['fitted velvet evening shirt and tailored trousers','opaque briefs with a satin robe','opaque silk lounge shorts and a fitted silk shirt'],female:['fitted satin evening dress with an open back','glamour lace lingerie with opaque intimate panels','opaque satin corset top and fitted evening skirt']},
  },
] as const

export function immersiveStage(level:number) {
  const stage=STAGES[level-1]
  if(!stage)throw Error('content_level_invalid')
  return stage
}

const LOWER_CEILING = [
  {es:'Primer contacto: curiosidad y humor respetuoso.',en:'First contact: curiosity and considerate humor.'},
  {es:'Amigos: confianza cotidiana y humor compartido.',en:'Friends: everyday ease and shared humor.'},
  {es:'Cercanos: atención personal y confianza demostrada en la conversación.',en:'Close: personal attention and trust expressed in conversation.'},
  {es:'Íntimos: conserva la complicidad y la franqueza dentro del tono solicitado.',en:'Intimate: preserve rapport and candor within the requested tone.'},
  {es:'Vínculo profundo: conserva la confianza y la profundidad emocional dentro del tono solicitado.',en:'Deep bond: preserve trust and emotional depth within the requested tone.'},
] as const

export function immersiveDialogueStage(level:number,effectiveLevel:number,language:'es'|'en'){
  return effectiveLevel<level?LOWER_CEILING[level-1][language]:immersiveStage(level)[language]
}

export function immersiveProgressInstruction(level:number,messageCount:number,language:'es'|'en'){
  const progress=immersiveFamiliarity(level,messageCount)
  const phase=progress<33
    ? {es:'Deja espacio para familiarizarse. Si el momento lo permite, propón un paso pequeño y fácil de rechazar.',en:'Leave room to get familiar. If the moment fits, suggest a small next step that is easy to decline.'}
    : progress<66
      ? {es:'Si hay confianza demostrada, retoma una complicidad concreta o toma una iniciativa personal que encaje con la escena.',en:'When trust is established, build on a specific shared moment or take a personal initiative that fits the scene.'}
      : {es:'Si la cercanía ya es mutua, expresa lo que te importa con más franqueza o continúa una iniciativa compartida.',en:'When closeness is already mutual, say more plainly what matters to you or carry a shared initiative forward.'}
  const label=language==='es'?'Avance en la etapa: ':'Stage progress: '
  const limit=language==='es'?' Respeta el techo y las señales del usuario, sin dar por hecha la reciprocidad.':' Respect the ceiling and the user’s cues, without assuming reciprocation.'
  return label+progress+'%. '+phase[language]+limit
}

export function immersiveFamiliarity(level:number,messageCount:number){
  const start=LEVELS[level-1].minMessages,next=getNextLevelThreshold(level)
  const elapsed=Math.max(0,messageCount-start)
  // The final stage keeps developing without setting a new target or level.
  const span=next===null?elapsed+start-LEVELS[level-2].minMessages:next-start
  return Math.min(99,Math.floor(elapsed/span*100))
}
