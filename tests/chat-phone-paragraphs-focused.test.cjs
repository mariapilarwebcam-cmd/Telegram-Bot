'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { loader } = require('./helpers/narrative-memory-harness.cjs')
const load = loader()
const { remoteChatBubbles } = load('lib/chat-phone-presentation.ts')
const { displayDialogue } = load('lib/natural-chat.ts')
const { visibleCharacterBudget } = load('lib/chat-resource-policy.ts')
const split = (text, max) => Array.from(remoteChatBubbles(text, max, 'es'))

// Assistant replies from the second qualitative evaluation, turns 6, 7, 8, 9 and 12.
const archived = [
  ['Una buena pregunta, un plan inesperado o un chisme jugoso. También un atardecer visto a tiempo.', '¿Tú qué prefieres: la aventura planeada o la que llega sola?'],
  ['Depende el humor. Artesanal si quiero sorpresa, ligera si solo quiero compañía y silencio.', '¿Hoy cómo está tu antojo?'],
  ['Queso con miel y unas nueces, no falla. O algo con limón si quieres frescura.', 'El trigo pide cosa sencilla. ¿La vas a acompañar con música?'],
  ['Descansar de verdad, sin pantallas. Y quizá estrenar una receta de pan, aunque salga torcido.', '¿Me avisas si la cerveza resulta buena? 😄'],
  ['Claro que sí, Luis. Era la de trigo, la ibas a probar por primera vez.', '¿Ya la conseguiste o te quedaste con las ganas? 😉'],
]

test('archived phone paragraphs produce two persisted bubbles without changing the reply', () => {
  const max = visibleCharacterBudget('new_free', 1)
  for (const expected of archived) {
    const content = expected.join('\n\n')
    const bubbles = split(content, max)
    assert.deepEqual(bubbles, expected)
    assert.equal(bubbles.join('\n\n'), content)
    assert.ok(content.length <= max)
    assert.deepEqual(Array.from(displayDialogue(JSON.parse(JSON.stringify(bubbles)), content).bubbles), expected)
  }
})

test('paragraph presentation respects the cap, explicit markers and protected text', () => {
  const limited = 'En seguida.\n\nDespués te cuento lo que pasó.'
  assert.deepEqual(split(limited, 'En seguida.'.length), ['En seguida.'])
  assert.deepEqual(split('Una.\n\nDos.\n\nTres.\n\nCuatro.'), ['Una.', 'Dos.', 'Tres.\n\nCuatro.'])
  assert.deepEqual(split('Primera.\n\nOtra idea.[[bubble]]Última.'), ['Primera.', 'Otra idea.', 'Última.'])
  assert.deepEqual(split('Una.\n\nDos.[[bubble]]Tres.[[bubble]]Cuatro.'), ['Una.\n\nDos.', 'Tres.', 'Cuatro.'])
  for (const protectedText of [
    'Dijo: «Empiezo aquí.\n\nY termino aquí».',
    'Te lo explico (empiezo aquí.\n\nY termino aquí).',
    '> Primera línea.\n\n> Segunda línea.',
    '1. Primera opción.\n\n2. Segunda opción.',
  ]) assert.deepEqual(split(protectedText), [protectedText])
  assert.deepEqual(split('Primera.\n`nota\n\ntextual`.'), ['Primera.\n`nota\n\ntextual`.'])
})
