export const proactiveTemplates = {
  es: [
    ['Tu chat con {name} está disponible.', 'Puedes retomar el chat con {name} cuando quieras.', 'Abre tu conversación con {name} si te apetece.'],
    ['Tu conversación anterior con {name} sigue disponible.', 'Puedes continuar el chat con {name} desde aquí.', 'Aquí tienes el acceso directo al chat con {name}.'],
    ['Si quieres volver a conversar con {name}, puedes abrir el chat aquí.', 'Cuando te venga bien, puedes volver al chat con {name}.', 'El chat con {name} está disponible para cuando decidas volver.'],
  ],
  en: [
    ['Your chat with {name} is available.', 'You can pick up your chat with {name} whenever you like.', 'Open your conversation with {name} when you feel like it.'],
    ['Your previous conversation with {name} is still available.', 'You can continue your chat with {name} from here.', 'Here’s a direct link to your chat with {name}.'],
    ['If you’d like to chat with {name} again, you can open the conversation here.', 'You can return to your chat with {name} at a time that suits you.', 'Your chat with {name} is available whenever you decide to return.'],
  ],
} as const

export function proactiveText(language:'es'|'en',slot:number,variant:number,name:string) {
  const text=proactiveTemplates[language][slot-1]?.[variant]
  if(!text)throw Error('proactive_template_invalid')
  return text.replace('{name}',()=>name)
}
