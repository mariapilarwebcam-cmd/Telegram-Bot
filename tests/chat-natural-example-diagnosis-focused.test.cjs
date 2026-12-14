'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { loader } = require('./helpers/narrative-memory-harness.cjs')
const load=loader()
const { buildNaturalSystemPrompt } = load('lib/ai.ts')
const { buildGenderRules } = load('lib/gender.ts')
const { withResponseBudget } = load('lib/chat-resource-policy.ts')
const { remoteChatBubbles, recentPhoneRhythm } = load('lib/chat-phone-presentation.ts')
const { naturalBubbles, withoutImmersiveProviderArtifacts } = load('lib/natural-chat.ts')

test('natural reply removes unequivocal laugh cues but keeps typed laughter and legitimate asides', () => {
  const spanish='Quemarla es todo un arte... digno de antorcha olímpica, jajaja. La próxima prueba en la cocina te sale mejor.'
  assert.deepEqual(Array.from(remoteChatBubbles(spanish+' (risas)',180,'es')),[spanish])
  assert.deepEqual(Array.from(remoteChatBubbles('(laughs) Nice one.',180,'en')),['Nice one.'])
  assert.deepEqual(Array.from(remoteChatBubbles('En serio (a las ocho).',180,'es')),['En serio (a las ocho).'])
  assert.deepEqual(Array.from(remoteChatBubbles('Es una comedia (risas grabadas).',180,'es')),['Es una comedia (risas grabadas).'])
  assert.deepEqual(Array.from(remoteChatBubbles('The caption says "(laughs)".',180,'en')),['The caption says "(laughs)".'])
  assert.deepEqual(Array.from(remoteChatBubbles('You made my day (laughs are contagious).',180,'en')),['You made my day (laughs are contagious).'])
  assert.deepEqual(Array.from(naturalBubbles('Se oye bien (risas).')),['Se oye bien (risas).'])
  assert.equal(withoutImmersiveProviderArtifacts('*Se ríe.* Qué bueno. (risas)'),'*Se ríe.* Qué bueno. (risas)')
})

test('natural composition uses contrasting examples and a single length limit in Spanish and English', () => {
  for (const language of ['es','en']) {
    const grammar=buildGenderRules(undefined,'female',language,'natural')
    assert.match(grammar,language==='es'?/expresiones neutras/:/neutral forms/)
    assert.ok(grammar.length<buildGenderRules(undefined,'female',language).length)
    const prompt=withResponseBudget(buildNaturalSystemPrompt(language,'NORMAL',1,'Maya.\n'+grammar),'recurring_free',1)
    assert.match(prompt,language==='es'?/Bien, descansa\./:/Good, get some rest\./)
    assert.match(prompt,language==='es'?/título o nombre específico que conozcas/:/give a title or name you know/)
    assert.match(prompt,language==='es'?/sin usarla para aplazar la respuesta/:/never to delay the answer/)
    assert.doesNotMatch(prompt,/Visible reply:/)
    assert.match(prompt,language==='es'?/Maximo 140 caracteres/:/Maximum 140 characters/)
  }
})

test('prior questions are not repeated as a system cue and legitimate questions are still delivered', () => {
  const history=[
    {role:'assistant',content:'¿Ya llegaste?'},
    {role:'assistant',content:'¿A qué hora abre?'},
  ]
  assert.equal(recentPhoneRhythm(history,'es'),'')
  assert.deepEqual(Array.from(remoteChatBubbles('¿Necesitas ayuda?',180,'es')),['¿Necesitas ayuda?'])
})
