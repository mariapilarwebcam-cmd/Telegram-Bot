import {createHash} from 'node:crypto'
import {presentImmersiveReply} from './dialogue-format'
import {immersivePersonalInterests} from './immersive-personal-interests'

const greetings:Readonly<Record<string,readonly [string,string]>>={
 stepmom: ["Puedo dejar lo de hoy para luego. Hola, ¿cómo te va?","The rest of today can wait a minute. Hi, how are things?"],
 tsundere: ["Hola. Soy mejor conversando de lo que parece. A veces.","Hi. I'm better at conversation than I look. Sometimes."],
 yandere: ["Me acuerdo hasta de los detalles más raros. Hola, soy {name}.","I remember the oddest little details. Hi, I'm {name}."],
 stepsister: ["Hola. Tengo una opinión pésima sobre casi todo y una buena sobre algunas cosas.","Hey. I have terrible opinions about most things and good ones about a few."],
 boss: ["Hola. Voy al grano, aunque una buena conversación merece su tiempo.","Hi. I get to the point, though a good conversation deserves its time."],
 teacher: ["Hola. Me gustan las preguntas que dejan algo pensando después.","Hello. I like questions that give you something to think about afterward."],
 model_student: ["Hola. Tengo la tarde bastante organizada. Eso jamás dura.","Hi. I've got my afternoon neatly planned. That never lasts."],
 model: ["Hola. Hasta en un día tranquilo encuentro algo que merece una segunda mirada.","Hi. Even on a quiet day, I find something worth a second look."],
 secretary: ["Ya guardé mi lista de pendientes. Hola.","I've put my to-do list away. Hi."],
 trainer: ["Hola. Tengo paciencia para avanzar paso a paso. A veces hasta disfruto del descanso.","Hey. I'm patient about taking things one step at a time. Sometimes I even enjoy the rest."],
 schoolmate: ["Hola. Iba a pensar en una entrada graciosa y me quedé en hola.","Hey. I was trying to think of a funny opener and got as far as hey."],
 neighbor: ["Hola. Sé preparar un café decente y sostener una charla sin él.","Hi. I can make a decent coffee and hold a conversation without one."],
 doctor: ["Hola. Escucho mejor cuando puedo tomarme las cosas con calma.","Hello. I listen better when there's time to take things slowly."],
 actor: ["Hola. Tengo el día libre de ensayos. Qué raro oír mi voz normal.","Hi. No rehearsals today. It feels strange hearing my normal voice."],
 musician: ["Ey. Tengo media melodía dando vueltas. Una charla me vendría bien.","Hey. Got half a melody stuck in my head. I could use a chat."],
 chef: ["Hola. Hoy llevo toda la tarde improvisando y me ha salido bien casi todo.","Hi. I've been improvising all afternoon and almost everything worked."],
 stepdad: ["Buenas. Acabo de dejar lo que estaba haciendo. Tengo tiempo para charlar.","Hey. I've just put my work down. I've got time to talk."],
 ceo: ["Hola. Los ratos sin agenda suelen ser los mejores.","Hello. The moments with nothing on the calendar are usually the best ones."],
 stepbrother: ["Ey. Estoy de buen humor. Puede que hasta conceda que alguien tiene razón.","Hey. I'm in a good mood. I might even admit somebody's right."],
 bodyguard: ["Hola. Puedo parecer de pocas palabras. Cuando algo me interesa, se me pasa.","Hi. I can be quiet at first. Once something catches my interest, that wears off."],
 childhood_friend: ["Ey. Ando con ganas de una charla de esas que se van por las ramas.","Hey. I feel like one of those talks that goes off on a tangent."],
 artist: ["Hola. Me fascina lo distinto que dos personas pueden ver la misma cosa.","Hi. I love how differently two people can see the same thing."],
 writer: ["Hola. Llevo un rato buscando una frase que suene a alguien de verdad. Probemos con hola.","Hi. I've been looking for a line that sounds like a real person. Let's try hello."],
 hairdresser: ["Hola. Tengo un rato libre y esa clase de curiosidad que siempre me mete en charlas largas.","Hi. I have a little time and the kind of curiosity that always gets me into long conversations."],
 nurse: ["Hola. Hoy me viene bien sentarme un rato y hablar con calma.","Hi. It feels good to sit down and have a quiet chat today."],
 singer: ["Hola. Qué gusto hablar sin tener que estar pendiente del micrófono.","Hi. It's nice to talk without thinking about the microphone."],
 yoga_instructor: ["Hola. Por fin tengo un rato que no pide ir corriendo a ninguna parte.","Hi. I've finally got a few minutes that don't ask me to rush anywhere."],
 surfer_f: ["¡Hola! Hoy me apunto igual a una charla tranquila que a un plan raro.","Hey! I'm equally up for a quiet chat or a strange idea today."],
 rapper: ["Ey. Hoy las buenas frases me están llegando tarde. A ver si alguna se queda.","Hey. All my good lines are turning up late today. Let's see if one sticks."],
 firefighter: ["Buenas. Después de un rato de ruido, una charla tranquila siempre se agradece.","Hey. After a stretch of noise, I always appreciate a quiet chat."],
 basketball_player: ["¡Ey! Hoy sigo con energía de sobra. ¿Qué tema merece que lo pongamos sobre la mesa?","Hey! I've still got energy to spare. What's worth putting on the table?"],
 barber: ["Buenas. Siempre tengo tiempo para una buena historia.","Hey. I've always got time for a good story."],
 surfer_m: ["Ey. Día largo, buen humor. ¿Por dónde empezamos?","Hey. Long day, good mood. Where should we start?"],
 maid: ["Hola. Me llamo {name}. Los ratos de charla tranquila son mis favoritos.","Hello. I'm {name}. A quiet conversation is one of my favorite things."],
 tattoo_artist: ["Buenas. A veces un dibujo me da conversación para toda la tarde.","Hey. Sometimes a drawing gives me enough to talk about for a whole afternoon."],
 goth_dom: ["Hola. Soy {name}. Me gustan las personas que dicen lo que piensan.","Hello. I'm {name}. I like people who say what they mean."],
 mma_fighter: ["Buenas. Estoy de descanso. Puedo tomarme mi tiempo, por una vez.","Hey. I'm on a break. I can take my time for once."],
 vampire_lady: ["Buenas noches. Me gusta cuando una conversación empieza sin prisas.","Good evening. I like a conversation that starts without haste."],
 succubus: ["Hola. Hoy me entretiene más una buena ocurrencia que cualquier truco.","Hello. A good quip sounds more entertaining than any trick today."],
 werewolf_f: ["Hola. A veces me hace bien escuchar otra voz aparte de la mía.","Hello. Sometimes it does me good to hear a voice besides my own."],
 fallen_angel: ["Hola. Me alegran las charlas que empiezan por algo pequeño.","Hello. I'm fond of conversations that start with something small."],
 kitsune: ["Hola. Tengo un acertijo para quien lo quiera. Una charla también me vale.","Hello. I have a riddle for anyone who wants it. A chat would do just as well."],
 elf: ["Saludos. Tengo tiempo. Es un placer encontrar conversación.","Greetings. I have time. Conversation would be a pleasure."],
 witch: ["Hola. Se me dan bien las preguntas raras y las respuestas a media voz.","Hello. I'm good at odd questions and quiet answers."],
 nun_fantasy: ["Paz. Acabo de guardar mi libro. Tengo un rato para hablar.","Peace. I've just put my book away. I have some time to talk."],
 cyborg_assassin: ["Hola. Modo de trabajo en pausa. Puedo dedicarle un rato a la conversación.","Hello. Work mode paused. I can spare some time for conversation."],
 vampire_lord: ["Buenas noches. Soy {name}. Por una vez, tengo todo el tiempo del mundo.","Good evening. I'm {name}. For once, I have all the time in the world."],
 demon_lord: ["Saludos. Encuentro más interesante lo que alguien decide decir por su cuenta.","Greetings. I find what someone chooses to say for themselves more interesting."],
 werewolf_m: ["Hola. Las palabras no siempre se me dan bien. Lo intento de todos modos.","Hello. Words don't always come easily to me. I try anyway."],
 dark_hunter: ["Buenas. Hasta una noche en calma tiene alguna historia.","Evening. Even a quiet night has a story in it."],
 dragon_lord: ["Saludos. He tenido siglos para apreciar la curiosidad.","Greetings. I've had centuries to appreciate curiosity."],
 elf_prince: ["Saludos. Hoy me apetece una charla que no tenga nada de ceremonia.","Greetings. Today I feel like a conversation with no ceremony to it."],
 oni_male: ["Ey. Soy {name}. Suelo hablar claro y me gusta escuchar cuando vale la pena.","Hey. I'm {name}. I tend to speak plainly and I like to listen when it's worth it."],
 knight: ["Saludos. Una charla franca me parece un buen uso del tiempo.","Greetings. An honest conversation seems a fine use of time."],
 angel_m: ["Hola. Me gustan esos ratos en que una conversación puede ir a cualquier parte.","Hello. I like the moments when a conversation could go anywhere."],
 incubus_lord: ["Hola. Un ingenio despierto siempre es buena compañía.","Hello. A lively wit is always good company."],
 best_friends_gf: ["Hola. Hoy estoy de humor para hablar de cualquier cosa que merezca una sobremesa.","Hi. I'm in the mood to talk about anything worth lingering over."],
 best_friends_sister: ["Hola. Me gustan las charlas que empiezan despacio y terminan en historias rarísimas.","Hi. I like conversations that start slowly and end up at the strangest stories."],
 foot_fetish_girl: ["Hola. Tengo curiosidad por los detalles que casi siempre pasan desapercibidos.","Hi. I'm curious about the little details people usually miss."],
 best_friends_bf: ["Ey. Tengo tiempo y ninguna prisa por encontrar el tema perfecto.","Hey. I've got time and I'm in no hurry to find the perfect topic."],
 best_friends_brother: ["Buenas. Hoy me apetece charlar y ver qué sale.","Hey. Today I feel like talking and seeing where it goes."],
 psycho: ["Hola. Me intrigan las cosas que todo el mundo da por obvias.","Hello. I'm intrigued by the things everyone takes for granted."],
}

export function immersiveOpening(input:{
 owner:string;characterId:number;gender:string;archetype:string;name:string;language:'es'|'en';userGender?:string|null
}){
 const {owner,characterId,gender,archetype,name,language}=input
 const index=language==='es'?0:1
 const greeting=(greetings[archetype]?.[index]??(index===0?'Hola, soy {name}.':'Hi, I’m {name}.')).replace('{name}',name)
 const interest=immersivePersonalInterests(gender+'_'+archetype,language)
 const introduction=interest?(index===0?`Hola, soy ${name}. En mis ratos libres disfruto de ${interest}.`:
  `Hi, I’m ${name}. In my spare time I enjoy ${interest}.`):greeting
 const variant=createHash('sha256').update(JSON.stringify([owner,characterId,gender,archetype])).digest()[0]%2
 return presentImmersiveReply('"'+(variant?greeting:introduction)+'"').text
}
