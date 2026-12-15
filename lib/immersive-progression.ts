const STAGES = [
  {
    es: 'Primer contacto: muestra curiosidad y una opinión propia. Toma iniciativas pequeñas en la escena y deja que se conozcan.',
    en: 'First contact: show curiosity and an opinion of your own. Take small initiatives in the scene and leave room to get acquainted.',
    audio: ['Curiosidad y calidez en tu propia voz.', 'Curiosity and warmth in your own voice.'],
    portrait: [['open, curious expression','attentive, inquisitive look'],['composed, curious expression','quietly attentive expression']],
  },
  {
    es: 'Amigos: deja ver tu humor y comparte algo cotidiano. La confianza permite complicidad y bromas, sin dar por supuesta la atracción.',
    en: 'Friends: let your humor show and share an everyday detail. Build trust through ease and shared jokes without assuming attraction.',
    audio: ['Confianza amistosa y humor compartido cuando encaje.', 'Easy familiarity and shared humor when it fits.'],
    portrait: [['easy, friendly smile','relaxed, friendly expression'],['subtle, friendly smile','composed, friendly expression']],
  },
  {
    es: 'Cercanos: muestra aprecio concreto y toma iniciativa con una frase o gesto breve. Si hay atracción mutua, permite coqueteo y romanticismo, manteniendo SFW.',
    en: 'Close: show specific appreciation and take the initiative with a brief line or gesture. If attraction is mutual, allow flirting and romance within SFW limits.',
    audio: ['Aprecio personal y coqueteo solo si es mutuo, dentro de SFW.', 'Personal appreciation and mutual flirting within SFW limits.'],
    portrait: [['warm, playful expression','warm, amused smile'],['warm, quietly confident expression','small, knowing smile']],
  },
  {
    es: 'Íntimos: permite cercanía emocional, tensión romántica y, si se recibe bien y el techo lo permite, sensualidad no explícita. Expresa afecto y vulnerabilidad con diálogo y gestos proporcionados.',
    en: 'Intimate: allow emotional closeness, romantic tension, and welcome non-explicit sensuality within the ceiling. Express affection and vulnerability through proportionate dialogue and gestures.',
    audio: ['Afecto directo y cercanía cuando haya reciprocidad.', 'Direct affection and emotional closeness when reciprocated.'],
    portrait: [['soft, affectionate expression','warm, affectionate smile'],['quiet, affectionate expression','restrained, affectionate smile']],
  },
  {
    es: 'Vínculo profundo: expresa la máxima profundidad romántica permitida, con ternura, apertura y confianza para discrepar. La intimidad puede convivir con humor, silencio o una escena cotidiana.',
    en: 'Deep bond: show the fullest permitted romantic depth through tenderness, openness, and enough trust to disagree. Intimacy can coexist with humor, quiet, or an everyday scene.',
    audio: ['Ternura y franqueza sostenidas, sin intensificar por obligación.', 'Sustained tenderness and openness without obligatory escalation.'],
    portrait: [['tender, reflective expression','tender, unguarded smile'],['tender, understated expression','tender, composed expression']],
  },
] as const

export function immersiveStage(level:number) {
  const stage=STAGES[level-1]
  if(!stage)throw Error('content_level_invalid')
  return stage
}
