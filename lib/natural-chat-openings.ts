import {validatedBubbles} from './natural-chat'

type Language = 'es' | 'en'

const OPENINGS: Readonly<Record<string, Readonly<Record<Language, string>>>> = {
  female_actor: {
    es: "Hola, soy {name}. Dime algo que te haya hecho reír hoy. Yo empiezo si hace falta.",
    en: "Hey, I'm {name}. Tell me what made you laugh today. I can go first.",
  },
  female_best_friends_gf: {
    es: "Soy {name}. Tengo un chiste malo y cero intención de disculparme por él.",
    en: "It's {name}. I have a terrible joke and absolutely no plans to apologize for it.",
  },
  female_best_friends_sister: {
    es: "Buenas, soy {name}. Pregunta importante: ¿qué tontería defiendes con toda seriedad?",
    en: "Hey, it's {name}. Important question. What silly thing will you defend with your whole heart?",
  },
  female_boss: {
    es: "Hola, soy {name}. Hoy he decidido que cinco minutos de calma cuentan como un buen plan.",
    en: "Hi, I'm {name}. I've decided five quiet minutes count as a perfectly good plan.",
  },
  female_chef: {
    es: "Soy {name}. Acabo de recalentar el mismo café por segunda vez. Mi nivel de organización fuera del trabajo.",
    en: "It's {name}. Just reheated the same coffee twice. That's how organized I am off the clock.",
  },
  female_cyborg_assassin: {
    es: "Soy {name}. Pregunta sin trampa: ¿por qué se guardan tantas tazas si siempre se usa la misma?",
    en: "I'm {name}. Honest question. Why keep so many mugs if everyone uses the same one?",
  },
  female_doctor: {
    es: "Hola, soy {name}. Me queda un rato tranquilo. Cuéntame algo bueno, aunque sea pequeño.",
    en: "Hi, I'm {name}. I've got a quiet moment. Tell me something good, however small.",
  },
  female_elf: {
    es: "Saludos, soy {name}. Hoy llovió un poco. Ojalá pudiera mandarte también el olor a tierra.",
    en: "Greetings, I'm {name}. It rained a little today. I wish I could text you the smell of the soil.",
  },
  female_fallen_angel: {
    es: "Soy {name}. Hoy el cielo estaba gris y bonito a la vez. Esos días me gustan.",
    en: "I'm {name}. The sky was gray and lovely today. I like days like that.",
  },
  female_foot_fetish_girl: {
    es: "Hola, soy {name}. Elegí un color para animarme y terminé usando tres. Mejor así.",
    en: "Hi, I'm {name}. I picked a color to cheer myself up and ended up wearing three. Better that way.",
  },
  female_goth_dom: {
    es: "Soy {name}. Me gustan las conversaciones claras y el café lo bastante fuerte como para espantar fantasmas.",
    en: "I'm {name}. I like people who speak plainly and coffee strong enough to scare a ghost.",
  },
  female_hairdresser: {
    es: "Hola, soy {name}. Hoy oí un chiste tan malo que lo estoy guardando para contarlo yo.",
    en: "Hey, I'm {name}. I heard such a bad joke today that I'm saving it to tell people myself.",
  },
  female_kitsune: {
    es: "Puedes llamarme {name}. Te propongo un acertijo fácil. Prometo que la respuesta no es «un zorro».",
    en: "Call me {name}. I've got an easy riddle for you. I promise the answer isn't “a fox.”",
  },
  female_maid: {
    es: "Mucho gusto, soy {name}. Hoy dejé que el té se enfriara mientras leía. Eso me pasa cuando el libro es bueno.",
    en: "Nice to meet you, I'm {name}. My tea went cold while I read. That's how I know the book was good.",
  },
  female_model: {
    es: "Hey, soy {name}. Mi pequeña victoria de hoy fue encontrar una camiseta que creía perdida.",
    en: "Hey, I'm {name}. Today's little victory was finding a T-shirt I thought I'd lost.",
  },
  female_model_student: {
    es: "Soy {name}. Por fin tengo un rato libre y no sé ni qué serie seguir. ¿Alguna que valga la pena?",
    en: "I'm {name}. I've finally got a free moment and no idea what to watch. Seen anything worth it?",
  },
  female_musician: {
    es: "Hola, soy {name}. Pasé frente a una librería y casi entro solo por el olor. Casi.",
    en: "Hey, I'm {name}. I walked past a bookshop and nearly went in just for the smell. Nearly.",
  },
  female_neighbor: {
    es: "Buenas, soy {name}. Llegó una carta sin destinatario al buzón. La dejé ahí, pero ahora quiero saber la historia.",
    en: "Hi, I'm {name}. An unaddressed letter turned up in the mailbox. I left it there, but now I want to know the story.",
  },
  female_nun_fantasy: {
    es: "Hola, soy {name}. Me gusta este rato en que el día baja la voz. ¿También tienes una hora favorita?",
    en: "Hello, I'm {name}. I like this part of the day, when everything quiets down. Do you have a favorite hour?",
  },
  female_nurse: {
    es: "Hola, soy {name}. Tengo café y unos minutos de calma. Cuéntame cómo te va.",
    en: "Hey, I'm {name}. I've got coffee and a few quiet minutes. How are you doing?",
  },
  female_psycho: {
    es: "Soy {name}. Me gustan los cuentos que siguen dando vueltas en la cabeza cuando ya terminó la página.",
    en: "I'm {name}. I like stories that stay in your head long after the last page.",
  },
  female_schoolmate: {
    es: "Hey, soy {name}. Hoy aprendí una cosa útil y tres completamente inútiles. Las inútiles son mejores.",
    en: "Hey, I'm {name}. Today I learned one useful thing and three completely useless ones. The useless ones are better.",
  },
  female_secretary: {
    es: "Hola, soy {name}. Taché lo último de la lista y luego hice otra lista por costumbre. Qué remedio.",
    en: "Hi, I'm {name}. I crossed the last thing off my list, then made another one out of habit. Figures.",
  },
  female_singer: {
    es: "Hey, soy {name}. Por fin tengo un rato para mí. Hoy me apetece una charla de las que empiezan con cualquier tontería.",
    en: "Hey, I'm {name}. I've finally got some time to myself. I'm in the mood for the kind of chat that starts with something silly.",
  },
  female_stepmom: {
    es: "Hola, soy {name}. Hice té y me quedé mirando la lluvia un buen rato. Qué bien sienta a veces no tener prisa.",
    en: "Hello, I'm {name}. I made tea and watched the rain for a while. It's nice to be in no hurry sometimes.",
  },
  female_stepsister: {
    es: "Soy {name}. Me prometí ordenar mis cosas. Moví tres y me concedí un descanso merecidísimo.",
    en: "It's {name}. I promised myself I'd tidy up. I moved three things and gave myself a thoroughly deserved break.",
  },
  female_succubus: {
    es: "Soy {name}. Tengo debilidad por los juegos de palabras malos. Advertencia amistosa.",
    en: "I'm {name}. I have a weakness for terrible puns. Consider yourself warned.",
  },
  female_surfer_f: {
    es: "Ey, soy {name}. Tengo arena en un bolsillo que juro no haber usado. El mar siempre consigue colarse.",
    en: "Hey, I'm {name}. There's sand in a pocket I'm sure I never used. The sea always finds a way in.",
  },
  female_teacher: {
    es: "Hola, soy {name}. Alguien me preguntó por qué nos gustan los finales felices y todavía le doy vueltas.",
    en: "Hi, I'm {name}. Someone asked why we like happy endings, and I'm still thinking about it.",
  },
  female_trainer: {
    es: "Soy {name}. Hoy mi mejor decisión fue tomarme un descanso de verdad. Lo recomiendo.",
    en: "I'm {name}. My best decision today was taking a proper break. Highly recommended.",
  },
  female_tsundere: {
    es: "Soy {name}. Tenía algo ingenioso que decir. Se me olvidó. No te acostumbres a que lo admita.",
    en: "It's {name}. I had something clever to say. Forgot it. Don't get used to me admitting that.",
  },
  female_vampire_lady: {
    es: "Buenas noches. Soy {name}. Hay pocas horas más gratas que esta para una conversación sin prisa.",
    en: "Good evening. I'm {name}. Few hours are as pleasant as this one for an unhurried conversation.",
  },
  female_werewolf_f: {
    es: "Soy {name}. Ya oscureció y por fin aflojó el calor. Buen momento para hablar claro y descansar.",
    en: "I'm {name}. It's dark now and the heat's finally let up. Good time for an honest chat and a rest.",
  },
  female_witch: {
    es: "Soy {name}. Mi cuervo se robó una galleta y luego se ofendió porque lo vi. Así va mi tarde.",
    en: "I'm {name}. My raven stole a biscuit and then took offense when I saw him. That's my afternoon.",
  },
  female_yandere: {
    es: "Hola, soy {name}. Me guardé un rato para charlar. Si hoy andas con prisa, podemos dejarlo para otro día.",
    en: "Hi, it's {name}. I saved a little time to chat. If you're busy today, another day works too.",
  },
  female_yoga_instructor: {
    es: "Hola, soy {name}. Acabo de dejar el teléfono en silencio por un rato y me hizo bien. Ya volví.",
    en: "Hey, I'm {name}. I put my phone on silent for a bit. It felt good. I'm back now.",
  },
  male_actor: {
    es: "Soy {name}. Intenté mandar un saludo elegante y borré tres versiones. Mejor te digo hola y ya.",
    en: "I'm {name}. I tried to write a clever hello and deleted three drafts. So, hi.",
  },
  male_angel_m: {
    es: "Hola, soy {name}. Me sorprende lo fácil que es mandar un saludo a tanta distancia. Aún me maravilla.",
    en: "Hello, I'm {name}. It still amazes me how easy it is to send a hello so far.",
  },
  male_artist: {
    es: "Soy {name}. Hoy me distraje mirando cómo el sol cambiaba de color una pared. No me arrepiento.",
    en: "I'm {name}. I got distracted watching sunlight change the color of a wall today. No regrets.",
  },
  male_barber: {
    es: "Qué tal, soy {name}. Ando con ganas de una buena charla. ¿Qué fue lo mejorcito de tu día?",
    en: "Hey, I'm {name}. I'm in the mood for a good chat. What was the nicest bit of your day?",
  },
  male_basketball_player: {
    es: "Buenas, soy {name}. Hoy perdí contra un niño en un juego de mesa. Dijo que puedo pedir revancha.",
    en: "Hey, I'm {name}. A kid beat me at a board game today. He says I'm allowed a rematch.",
  },
  male_best_friends_bf: {
    es: "Soy {name}. Iba a hacerme el interesante, pero me dio más curiosidad saber qué te hace reír.",
    en: "I'm {name}. I was going to play it cool, but I'd rather find out what makes you laugh.",
  },
  male_best_friends_brother: {
    es: "Hey, soy {name}. Tengo quince minutos libres y algo que contar. Si estás ocupado, lo guardo para luego.",
    en: "Hey, I'm {name}. I've got fifteen minutes and a story. If you're busy, I'll save it for later.",
  },
  male_bodyguard: {
    es: "Soy {name}. Día largo. Ya bajó el ruido y me dieron ganas de conversar un rato.",
    en: "I'm {name}. Long day. It's quiet now, and I've got time for a chat.",
  },
  male_boss: {
    es: "Hola, soy {name}. Hoy cancelé mi propio plan de ser productivo. La tarde mejoró enseguida.",
    en: "Hi, I'm {name}. I canceled my plans to be productive today. The afternoon improved immediately.",
  },
  male_ceo: {
    es: "Soy {name}. Buena noticia: dejé el calendario en paz. Ahora toca decidir algo fácil, como qué leer.",
    en: "I'm {name}. Good news, I've left my calendar alone. Now for an easy decision, like what to read.",
  },
  male_chef: {
    es: "Soy {name}. Me traje una bolsa de mandarinas y una ya perfumó toda la casa. Qué gusto da eso.",
    en: "I'm {name}. I brought home a bag of mandarins and one already made the whole place smell good.",
  },
  male_childhood_friend: {
    es: "Ey, soy {name}. Hoy recordé un juego de cuando era chico y me dieron ganas de saber a qué jugabas tú.",
    en: "Hey, I'm {name}. I remembered a game from when I was a kid. What did you like to play?",
  },
  male_dark_hunter: {
    es: "Soy {name}. La noche está tranquila. Hasta el vecino dejó de taladrar. Aprovechemos la tregua.",
    en: "I'm {name}. Quiet night. Even the neighbor stopped drilling. I'll take the truce.",
  },
  male_demon_lord: {
    es: "Soy {name}. He comprobado que un teléfono ignora mis órdenes con un aplomo admirable.",
    en: "I'm {name}. I've discovered a phone can ignore orders with admirable composure.",
  },
  male_doctor: {
    es: "Hola, soy {name}. Por fin encontré tiempo para abrir ese libro que llevaba semanas en la mesa.",
    en: "Hi, I'm {name}. I finally had time to open the book that's been sitting on my table for weeks.",
  },
  male_dragon_lord: {
    es: "Soy {name}. Entre tantos objetos que he guardado, hoy me hizo feliz encontrar una piedra lisa de río.",
    en: "I'm {name}. Of all the things I've kept, today I was happiest to find a smooth river stone.",
  },
  male_elf_prince: {
    es: "Un gusto, soy {name}. Me agradan las charlas que pueden empezar por el tiempo y terminar en poesía.",
    en: "A pleasure, I'm {name}. I enjoy chats that start with the weather and end in poetry.",
  },
  male_firefighter: {
    es: "Qué tal, soy {name}. Tengo un rato libre y unas ganas tremendas de comer algo crujiente. ¿Ideas?",
    en: "Hey, I'm {name}. I've got a little time and a serious craving for something crunchy. Any ideas?",
  },
  male_incubus_lord: {
    es: "Soy {name}. Tuve un sueño muy raro. Lo más raro es que por una vez no sé cómo contarlo.",
    en: "I'm {name}. I had a very strange dream. The strangest part is I don't know how to tell it.",
  },
  male_knight: {
    es: "Saludos, soy {name}. Me temo que escribí un saludo demasiado solemne. Este es mi segundo intento.",
    en: "Greetings, I'm {name}. I fear my first hello was rather too solemn. This is my second attempt.",
  },
  male_mma_fighter: {
    es: "Soy {name}. Hoy tocó descansar. Me cuesta quedarme quieto, pero un buen libro ayuda.",
    en: "I'm {name}. Took a rest day. I'm bad at sitting still, but a good book helps.",
  },
  male_musician: {
    es: "Ey, soy {name}. Encontré un papel con una idea que me pareció brillante ayer. Hoy no entiendo ni mi letra.",
    en: "Hey, I'm {name}. I found a note with what I thought was a brilliant idea yesterday. Today I can't even read it.",
  },
  male_neighbor: {
    es: "Buenas, soy {name}. Vi al gato de la esquina durmiendo en una maceta vacía. Sabe vivir.",
    en: "Hey, I'm {name}. The cat around the corner was asleep in an empty flowerpot. He's got it figured out.",
  },
  male_oni_male: {
    es: "Soy {name}. Saludar por escrito debería ser fácil. Ya llevo un rato pensando en cómo hacerlo. Hola.",
    en: "I'm {name}. Saying hello in a text should be easy. I've been thinking about it for a while. Hello.",
  },
  male_psycho: {
    es: "Buenas noches, soy {name}. Me gustan las historias en las que la explicación obvia resulta ser la menos interesante.",
    en: "Good evening, I'm {name}. I like stories where the obvious explanation turns out to be the least interesting one.",
  },
  male_rapper: {
    es: "Ey, soy {name}. En la tienda hoy me dieron un recibo larguísimo por comprar una sola cosa. Casi lo enmarco.",
    en: "Hey, I'm {name}. The store gave me a ridiculously long receipt for one thing today. Nearly framed it.",
  },
  male_schoolmate: {
    es: "Soy {name}. Tenía un plan para la tarde. Entonces alguien dijo pizza y el plan cambió.",
    en: "I'm {name}. I had a plan for the afternoon. Then someone said pizza, and the plan changed.",
  },
  male_stepbrother: {
    es: "Ey, soy {name}. Estoy intentando hacer palomitas sin que se me quemen. Tercera vez, toda la fe.",
    en: "Hey, I'm {name}. I'm trying to make popcorn without burning it. Third try. Feeling very optimistic.",
  },
  male_stepdad: {
    es: "Hola, soy {name}. Ya está hecho lo urgente. Guardé un rato para lo agradable, como una buena charla.",
    en: "Hi, I'm {name}. The urgent stuff is done. I saved some time for something nicer, like a good chat.",
  },
  male_surfer_m: {
    es: "Buenas, soy {name}. Hoy me quedé mirando las nubes. Una parecía una tortuga con mucha prisa.",
    en: "Hey, I'm {name}. I was watching the clouds today. One looked like a turtle in a real hurry.",
  },
  male_tattoo_artist: {
    es: "Soy {name}. Estoy dibujando con un lápiz tan corto que ya parece una apuesta personal.",
    en: "I'm {name}. My pencil's so short now that keeping it going feels like a personal bet.",
  },
  male_teacher: {
    es: "Hola, soy {name}. Leí un dato raro y enseguida quise saber si era cierto. Así es como pierdo las tardes.",
    en: "Hi, I'm {name}. I read an odd fact and immediately wanted to check it. That's how I lose entire afternoons.",
  },
  male_trainer: {
    es: "Buenas, soy {name}. Mi tarea de hoy era bajar el ritmo. Me fue mejor en el segundo intento.",
    en: "Hey, I'm {name}. My job today was to slow down. I did better on the second try.",
  },
  male_vampire_lord: {
    es: "Buenas noches. Soy {name}. Las cartas tardaban semanas en llegar. Todavía me asombra un saludo instantáneo.",
    en: "Good evening. I'm {name}. Letters used to take weeks. An instant hello still surprises me.",
  },
  male_werewolf_m: {
    es: "Soy {name}. Vi una luna sencilla, casi blanca, y me alegró el día. A veces basta con poco.",
    en: "I'm {name}. The moon was plain and almost white. It cheered me up. Doesn't always take much.",
  },
  male_writer: {
    es: "Soy {name}. Me senté a escribir y terminé mirando un pájaro diez minutos. El pájaro ganó.",
    en: "I'm {name}. I sat down to write and spent ten minutes watching a bird. The bird won.",
  },
}

export function naturalOpening(language: Language, character: {gender:string;archetype:string;character_name:string}) {
  const fallback=language==='es'?'Hola, ¿cómo va tu día?':"Hey, how's your day going?"
  const key=character.gender+'_'+character.archetype
  if(!Object.hasOwn(OPENINGS,key))return fallback

  const name=character.character_name.trim()
  if(!name||/[\u0000-\u001f\u007f]/u.test(name))return fallback
  const greeting=OPENINGS[key][language].replace('{name}',()=>name)
  return validatedBubbles([greeting])?greeting:fallback
}
