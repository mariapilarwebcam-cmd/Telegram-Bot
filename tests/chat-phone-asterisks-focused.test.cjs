'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { loader } = require('./helpers/narrative-memory-harness.cjs')
const load = loader()
const { remoteChatBubbles } = load('lib/chat-phone-presentation.ts')
const { naturalBubbles, validatedBubbles, withoutImmersiveProviderArtifacts } = load('lib/natural-chat.ts')

function render(text, language) {
  const bubbles = Array.from(remoteChatBubbles(text, 220, language))
  if (bubbles.length) assert.ok(validatedBubbles(bubbles))
  return bubbles
}

test('the archived Seraphina recommendation retains the original title as plain text', () => {
  const original = '*El Gabinete del Doctor Caligari* quizá te inquiete con gracia. Sus sombras tienen una sinceridad que el cine moderno olvidó.'
  assert.deepEqual(render(original,'es'),[
    'El Gabinete del Doctor Caligari quizá te inquiete con gracia. Sus sombras tienen una sinceridad que el cine moderno olvidó.',
  ])
})

test('Spanish and English titles and emphasis survive without their formatting marks', () => {
  for (const [language, input, expected] of [
    ['es','Prefiero **Nosferatu**. El final me parece *buenísimo*.','Prefiero Nosferatu. El final me parece buenísimo.'],
    ['es','**Me encanta ese final**.','Me encanta ese final.'],
    ['en','I liked *Smiling Friends*. The ending was **surprisingly good**.','I liked Smiling Friends. The ending was surprisingly good.'],
    ['en','*The Cabinet of Dr. Caligari* is worth a look.','The Cabinet of Dr. Caligari is worth a look.'],
    ['en','This movie was *great','This movie was great'],
  ]) assert.deepEqual(render(input,language),[expected])
})

test('unmistakable narrative actions stay hidden even beside legitimate emphasis', () => {
  for (const [language, input, expected] of [
    ['es','*Con una sonrisa* Te recomiendo **Nosferatu**. (risas)','Te recomiendo Nosferatu.'],
    ['es','**Se ajusta la chaqueta** Buenas noches. *te abrazo*','Buenas noches.'],
    ['en','*I wave* **Good night.** (laughs)','Good night.'],
    ['en','*I lean closer* Try *The General*.','Try The General.'],
    ['en','*I take a deep breath* Text me later.','Text me later.'],
    ['es','*Me acomodo en la silla*',''],
  ]) assert.deepEqual(render(input,language),expected?[expected]:[])
})

test('the asterisk adjustment is scoped to written natural chat', () => {
  assert.deepEqual(Array.from(naturalBubbles('Try *The General*.')),['Try.'])
  const scene='*Se ríe.* «Buenas noches.»'
  assert.equal(withoutImmersiveProviderArtifacts(scene),scene)
})
