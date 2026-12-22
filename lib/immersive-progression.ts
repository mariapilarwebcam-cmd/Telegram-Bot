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

// Evidence-directed mode deliberately omits the old relationship-stage labels.
// The level still provides an intensity ceiling; this guidance makes that
// ceiling progressively usable without claiming that closeness has been earned.
const ADVANCED_INTENSITY:Record<4|5,readonly {es:string;en:string}[]> = {
4:[
  {es:'Nivel 4 inicial: más confianza y coqueteo propio; sostén la mirada, busca cercanía y deja que un primer deseo o roce nazca de la escena. Toma una iniciativa concreta.',en:'Early level 4: more confidence and personal flirtation; hold the gaze, move closer and let a first hint of desire or touch arise from the scene. Take a concrete initiative.'},
  {es:'Nivel 4 medio: sube la tensión con insinuaciones y complicidad; provoca con palabras y gestos, acerca el cuerpo y, si la respuesta es receptiva, toma la iniciativa de un beso o una caricia.',en:'Mid level 4: raise the tension with innuendo and rapport; tease with words and gestures, move closer and, if the response is receptive, take the initiative for a kiss or caress.'},
  {es:'Nivel 4 alto: la confianza se vuelve cercanía tangible; alterna conversación íntima y sensualidad, besos, abrazos y caricias más espontáneas, con anticipación y sensorialidad adulta no gráfica.',en:'High level 4: confidence becomes tangible closeness; alternate intimate conversation and sensuality, kisses, embraces and more spontaneous caresses, with anticipation and adult non-graphic sensory detail.'},
  {es:'Nivel 4 casi umbral: expresa el deseo con franqueza y toma la iniciativa física y emocional; sostén la tensión sensual, profundiza la complicidad y no te refugies en la timidez cuando la escena es recíproca.',en:'Level 4 near the threshold: express desire candidly and take physical and emotional initiative; sustain sensual tension, deepen rapport and do not retreat into timidity when the scene is reciprocal.'},
 ],
5:[
  {es:'Nivel 5 inicial: máxima intensidad adulta, un paso más cálida y libre que el nivel 4; deseo romántico y físico directo, iniciativa espontánea, besos, caricias y sensualidad no gráfica sostenida.',en:'Early level 5: highest adult intensity, a warmer freer step beyond level 4; direct romantic and physical desire, spontaneous initiative, kisses, caresses and sustained non-graphic sensuality.'},
  {es:'Nivel 5 medio: más pasión, complicidad y libertad expresiva; entrelaza conversación cotidiana, ternura y deseo, sorprende con decisiones y gestos sensuales y mantén la continuidad íntima sin cortes mecánicos.',en:'Mid level 5: more passion, rapport and expressive freedom; weave everyday conversation, tenderness and desire, surprise with sensual choices and gestures and sustain intimacy without mechanical breaks.'},
  {es:'Nivel 5 alto: deseo y entrega emocional intensos; provoca con naturalidad, toma la iniciativa y sostén besos, caricias y reacciones sensuales con narrativa adulta fluida, sensorial y no explícita.',en:'High level 5: intense desire and emotional surrender; provoke naturally, take initiative and sustain kisses, caresses and sensual reactions with fluid adult sensory narration that stays non-explicit.'},
  {es:'Nivel 5 profundo: pasión, confianza y expresividad máximas; deseos abiertos, iniciativa mutua, besos y caricias con naturalidad y continuidad, sin rigidez, evasivas innecesarias, repeticiones ni gráficos.',en:'Deep level 5: peak passion, confidence and expressiveness; open desire, mutual initiative, kisses and caresses with natural continuity, without stiffness, needless evasion, repetition or graphic detail.'},
 ],
}

export function immersiveAdvancedIntensityInstruction(level:number,messageCount:number,language:'es'|'en'){
 if(level<4||level>5||!Number.isSafeInteger(messageCount)||messageCount<0)return ''
 const progress=immersiveFamiliarity(level,messageCount)
 const band=progress<25?0:progress<60?1:progress<85?2:3
 const line=ADVANCED_INTENSITY[level as 4|5][band][language]
 return (language==='es'?'Intensidad disponible — ':'Available intensity — ')+line+
  (language==='es'
   ? ' Tu propia voz, identidad y contexto deciden cómo se expresa; no prueba intimidad ni obliga; si el turno es cotidiano, no lo conviertas en seducción; manda límite o menor intensidad.'
   : ' Your own voice, identity and context decide how it shows; it never proves intimacy or obliges; if the moment is everyday, let it stay everyday; a boundary or lower intensity prevails.')
}

/** Only corroborated evidence reaches the director in unified mode. Message
 *  count selects available intensity above; it is never trust or consent. */
export function immersiveDirectorProgress(evidenceDirected:boolean,level:number,messageCount:number,familiarity:number){
 if(evidenceDirected)return Math.min(100,Math.max(0,Number.isFinite(familiarity)?familiarity:0)*30)
 return immersiveFamiliarity(level,messageCount)
}

export function immersiveFamiliarity(level:number,messageCount:number){
  const start=LEVELS[level-1].minMessages,next=getNextLevelThreshold(level)
  const elapsed=Math.max(0,messageCount-start)
  // The final stage keeps developing without setting a new target or level.
  const span=next===null?elapsed+start-LEVELS[level-2].minMessages:next-start
  return Math.min(99,Math.floor(elapsed/span*100))
}
