const {test}=require('node:test')
const assert=require('node:assert/strict')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const fixture=require('./fixtures/natural-presentation-real-20261212.json')
const {displayDialogue,naturalBubbles,presentNaturalBubbles,readDisplayBubbles}=loader()('lib/natural-chat.ts')
const present=(bubbles,lang='es')=>Array.from(presentNaturalBubbles(bubbles,lang))

test('the 21 original provider replies keep their text and only split clear reactions',()=>{
 assert.equal(fixture.length,21)
 const changed=[]
 for(const {request,raw,stored,expectedFirst} of fixture){
  assert.deepEqual(Array.from(naturalBubbles(raw,180)),stored,'Original reply '+request)
  const content=stored.join('\n\n')
  const after=present(stored)
  assert.equal(after.join(''),content,'Original text '+request)
  if(expectedFirst){
   assert.deepEqual(after,[expectedFirst,content.slice(expectedFirst.length)])
   changed.push(request)
  }else assert.deepEqual(after,stored)
 }
 assert.deepEqual(changed,[3,4,6])
})

test('conservative presentation preserves short, dependent, quoted and explicit messages',()=>{
 for(const [language,line] of [
  ['es','Claro.'],
  ['es','Claro. Aunque podríamos esperar.'],
  ['es','Ella dijo: «Hola. ¿Qué tal?» Por cierto, sonaba alegre.'],
  ['en','She wrote: “Nice. Tell me more.”'],
  ['en',"Sure. (That was the plan.)"],
  ['en','Okay. And then we can decide.'],
  ['en',"She wrote:'It works. By the way, wait.'"],
 ]){
  assert.deepEqual(present([line],language),[line])
 }
 const explicit=['Sure. Let me check.','I can call later.']
 assert.equal(presentNaturalBubbles(explicit,'en'),explicit)
 const ideas='Sure. I can check tomorrow. By the way, did the book arrive? On another note, try the tea.'
 assert.deepEqual(present([ideas],'en'),['Sure. ','I can check tomorrow. ','By the way, did the book arrive? On another note, try the tea.'])
 assert.equal(present([ideas],'en').join(''),ideas)
 assert.deepEqual(present(["Sure. It's ready."],'en'),['Sure. ',"It's ready."])
})

test('original message metadata and commercial tail survive recovery and presentation',()=>{
 const stored=['Claro. Cuéntame del libro.']
 const content=stored[0]+'\n\n[[audio:/api/audio-operations/content?message_id=17]]'
 const loaded=readDisplayBubbles(JSON.stringify(stored),content)
 const visible=displayDialogue(loaded,content)
 assert.deepEqual(Array.from(loaded),stored)
 assert.deepEqual(present(visible.bubbles),['Claro. ','Cuéntame del libro.'])
 assert.equal(visible.tail,'[[audio:/api/audio-operations/content?message_id=17]]')
 assert.equal(displayDialogue(undefined,content),undefined)
 assert.equal(displayDialogue(['Texto distinto'],content),undefined)
})
