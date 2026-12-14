const {test} = require('node:test')
const assert = require('node:assert/strict')
const {loader} = require('./helpers/narrative-memory-harness.cjs')
const {remoteChatBubbles, recentPhoneRhythm} = loader()('lib/chat-phone-presentation.ts')
const render = (...args) => Array.from(remoteChatBubbles(...args))

test('phone replies strip direct present physical contact in English and Spanish',()=>{
  assert.deepEqual(render("I'm right next to you. I hold your hand. Tell me about your day."),['Tell me about your day.'])
  assert.deepEqual(render('Estoy a tu lado. Te tomo de la mano. Cuéntame qué pasó.',undefined,'es'),['Cuéntame qué pasó.'])
  assert.deepEqual(render('«Te veo aquí junto a mí.»',undefined,'es'),[])
})

test('phone replies keep quotes, memories, plans and figurative or remote expressions',()=>{
  const examples = [
    ['en','She told me, “I hold your hand when you need me.”', 'She told me, “I hold your hand when you need me.”'],
    ['en','I remember when I held your hand.','I remember when I held your hand.'],
    ['en',"We can sit together when we meet.","We can sit together when we meet."],
    ['en',"I'm by your side through this.","I'm by your side through this."],
    ['es','Te veo aquí en la foto.','Te veo aquí en la foto.'],
    ['es','Estoy a tu lado en esto.','Estoy a tu lado en esto.'],
    ['es','Te abrazo desde lejos.','Te abrazo desde lejos.'],
    ['en',"I'm here with you.","I'm here with you."],
    ['en',"I sit beside you tomorrow, once we meet.","I sit beside you tomorrow, once we meet."],
    ['es','Ojalá estuviera junto a ti esta noche.','Ojalá estuviera junto a ti esta noche.'],
  ]
  for (const [language,input,expected] of examples) assert.deepEqual(render(input,undefined,language),[expected])
})

test('phone groups follow explicit separators and clear rhythm changes within the visible cap',()=>{
  assert.deepEqual(render('Me gusta la idea. Por cierto, ¿viste el partido?',undefined,'es'),['Me gusta la idea.','Por cierto, ¿viste el partido?'])
  assert.deepEqual(render('Sure.\n[[bubble]]\nTake your time.\n[[bubble]]\nTell me later.'),['Sure.','Take your time.','Tell me later.'])
  assert.deepEqual(render('I bought a new book. It is about birds.'),['I bought a new book. It is about birds.'])
  const limited = render('Nice! By the way, I have a recommendation.',18)
  assert.ok(limited.join('\n\n').length <= 18)
  assert.deepEqual(limited,['Nice!'])
})

test('recent emoji guidance is contextual and ignores emoji in user messages',()=>{
  const user = {role:'user',content:'🧡'}
  const plain = {role:'assistant',content:'See you later.'}
  const reaction = {role:'assistant',content:'Sure 🙂'}
  assert.equal(recentPhoneRhythm([reaction,user,plain,user],'en'),'')
  assert.match(recentPhoneRhythm([reaction,user,reaction,plain],'en'),/used emoji in recent messages/)
  assert.match(recentPhoneRhythm([reaction,reaction],'es'),/según lo que estés expresando ahora/)
})

// Only the generated dialogue from the 14 Dec 2026 qualitative validation.
const archivedNaturalReplies = [
  [1,"Ay, hija, negro y sin azúcar, como quien no quiere la cosa. Es lo único que me mantiene despierta hasta las seis. ¿Y tú? ¿Eres de las que duerme ocho horas o de las que sobreviven?"],
  [2,"Turno tranquilo, de los que el tiempo se estira. Pero así da chance de pensar en cosas lindas, como el café."],
  [3,"Uff, buena pregunta. A veces me baño con agua caliente y pongo música. Otras veces, solo camino hasta casa en silencio, dejando que el aire de la noche me cambie los pensamientos."],
  [4,"Alguna de bossa nova, suave pero con ritmo. Algo que invite a respirar hondo y soltar el día. ¿Tú qué escuchas?"],
  [5,"¡Hola! Pues entre pendientes y el ruido de la ciudad. Un café suena bien, aquí solo tengo té. ¿Me cuentas cómo va tu tarde? 😄"],
  [6,"Una buena conversación con alguien inesperado, y el café recién hecho. También me da curiosidad saber qué piensa la gente cuando no está ocupada. ¿Tú qué harías si tuvieras un día libre de verdad?"],
  [7,"Uy, depende del día. Si estoy relajada, una artesanal con carácter. Si vengo de un día largo, algo ligero que no complique 😌"],
  [8,"Yo le pondría un toque de limón y sal, para que la ligera se sienta fresca. 😄"],
  [9,"Pues nada especial, pero ando con ganas de tapear por el centro. Conoces algún sitio nuevo o sigues fiel a los de siempre?"],
  [12,"¿Esa IPA artesanal que nombraste del tiendita? La anoté mentalmente pero mi memoria es un colador 😅. Mejor me la repites y la fijo."],
]

test('independent questions split in English while alternatives, leads and quotations stay grouped',()=>{
  assert.deepEqual(render('I had a quiet weekend. What have you been reading?'),['I had a quiet weekend.','What have you been reading?'])
  assert.deepEqual(render('I’ve just got home. How was work?'),['I’ve just got home.','How was work?'])
  for (const text of [
    'I have a question. Can we reschedule?',
    'One option is tea. The other is coffee.',
    '¿Vienes mañana? ¿Prefieres el viernes?',
    'She said, “Never mind. Are you sure?” Then she left.',
    'Me interesa (si es por la mañana). ¿Tienes horario?',
  ]) assert.deepEqual(render(text),[text])
  const exact = 'I had a quiet weekend. What have you been reading?'
  assert.deepEqual(render(exact,exact.length),[exact])
})

test('ten archived natural replies split by intent without changing words or punctuation',()=>{
  const same = [2,7,8,12]
  const expectedAfter = {
    1:['hasta las seis.'],
    3:['buena pregunta.'],
    4:['soltar el día.'],
    5:['¡Hola!','solo tengo té.'],
    6:['cuando no está ocupada.'],
    9:['tapear por el centro.'],
  }
  assert.equal(archivedNaturalReplies.length,10)
  for (const [turn,raw] of archivedNaturalReplies) {
    const bubbles = render(raw,undefined,'es')
    assert.equal(bubbles.join(' '),raw,'same content on turn '+turn)
    if (same.includes(turn)) assert.deepEqual(bubbles,[raw],'connected intent on turn '+turn)
    else {
      assert.equal(bubbles.length,expectedAfter[turn].length+1,'bubble count on turn '+turn)
      expectedAfter[turn].forEach((ending,i)=>assert.ok(bubbles[i].endsWith(ending),'intent boundary on turn '+turn))
    }
  }
})
