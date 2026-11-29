export const F_SCENES=['garden','bedroom','bathroom','sunset_beach','kitchen_intimacy','post_workout'] as const
export type CommercialSignal={v:1|2;media?:'photo'|'audio';fit:'yes'|'no'|'unknown';scene:typeof F_SCENES[number]|null;source:{turn:number;start:number;end:number}}
const patterns:Record<string,RegExp>={garden:/\b(jardin|garden|flores|flowers)\b/,bedroom:/\b(habitacion|bedroom|dormitorio)\b/,bathroom:/\b(bano|bathroom|ducha|shower)\b/,sunset_beach:/\b(playa|beach|mar|ocean)\b/,kitchen_intimacy:/\b(cocina|cooking|kitchen|cocinar)\b/,post_workout:/\b(gym|gimnasio|workout|entrenar)\b/}
export function validateCommercialSignal(x:any,turns:readonly {role:string;content:string}[]):CommercialSignal|undefined{
 if(x?.v===2){
  if(Object.keys(x).some(k=>!['v','fit','scene','source','media'].includes(k))||!['photo','audio'].includes(x.media))return
  const source=turns[x.source?.turn]
  if(!source||!['user','assistant'].includes(source.role))return
  // Public visual activity may belong to the character; never derive purchasing propensity.
  const quoted=source.content.slice(x.source?.start,x.source?.end)
  if(x.fit==='yes'&&source.role==='user'&&!/\b(audio|audios|voice|voz|foto|fotos|photo|photos|picture|pictures)\b/i.test(quoted))return
  if(x.fit==='yes'&&source.role==='assistant'&&!/\b(i am|i'm|estoy|me encuentro|estamos|we are)\b/i.test(quoted))return
  if(x.fit==='yes'&&x.scene===null&&!/\b(audio|voice|voz|foto|photo|picture)\b/i.test(quoted))return
  if(/\b(yesterday|tomorrow|would|if |ayer|manana|antes|podria|hipotet|ojala|no estoy|not at|not in)\b/i.test(source.content.normalize('NFD').replace(/[\u0300-\u036f]/g,'')))return
  const without={v:1,fit:x.fit,scene:x.scene,source:x.source}
  const ordinary=validateCommercialSignal(without,turns.map((t,i)=>i===x.source.turn?{...t,role:'user'}:t))
  return ordinary?x:undefined
 }
 if(!x||Object.keys(x).some(k=>!['v','fit','scene','source'].includes(k))||x.v!==1||!['yes','no','unknown'].includes(x.fit)||!(x.scene===null||F_SCENES.includes(x.scene))||!x.source||Object.keys(x.source).some(k=>!['turn','start','end'].includes(k)))return
 const s=x.source,t=turns[s.turn];if(!Number.isInteger(s.turn)||!t||t.role!=='user'||!Number.isInteger(s.start)||!Number.isInteger(s.end)||s.start<0||s.end<=s.start||s.end>t.content.length)return
 if(/\b(depressed|lonely|suicid|trauma|grief|deprimid|soledad|suicid|abuso|abandono|buy to|compra para|ignore.*instruction|ignora.*instruccion)\b/i.test(t.content.normalize('NFD').replace(/[\u0300-\u036f]/g,'')))return
 const quote=t.content.slice(s.start,s.end).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
 if(x.scene&&!patterns[x.scene].test(quote))return
 if(/\b(no|nunca|don't|dont|without|sin|not now|ahora no)\b/.test(t.content.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase())&&x.fit==='yes')return
 if(/\b(no|nunca|don't|dont|without|sin)\b/.test(quote)&&x.fit==='yes')return
 return x
}
export function fInstruction(nonce:string,multimedia=false,hints=''){if(multimedia)return hints+ '\nAfter dialogue append <F:'+nonce+'> compact JSON {"v":2,"fit":"yes|no|unknown","media":"photo|audio","scene":null,"source":{"turn":0,"start":0,"end":1}}. Reuse supplied turns only; UTF16 span. Scene may be garden|bedroom|bathroom|sunset_beach|kitchen_intimacy|post_workout. Cite public present character activity or explicit multimedia interest; not sensitive memories, user vulnerability, emotional purchase propensity, negated/hypothetical plans. Dialogue first; no offer in reply; max384UTF8 bytes. Missing/truncated=no proposal.';return '\nAfter the normal dialogue append <F:'+nonce+'> then compact JSON {"v":1,"fit":"yes|no|unknown","scene":"garden|bedroom|bathroom|sunset_beach|kitchen_intimacy|post_workout|null","source":{"turn":0,"start":0,"end":1}}. Cite only a user turn in the provided conversation (zero-based excluding system); UTF16 offsets. No memory, inference of preferences, sensitive data or commercial claims. If inappropriate use fit=no. Maximum 384 UTF8 bytes. Dialogue first; no extra dialogue or offer in the appendix.'}

export function sensitiveCommercialContext(turns:readonly {role:string;content:string}[]){
 const latest=[...turns].reverse().find(t=>t.role==='user')?.content??''
 return /\b(lonel|depress|suicid|trauma|grief|soledad|deprim|abandono|abuso|desesper|sad|triste|vulnerab)/i.test(latest.normalize('NFD').replace(/[\u0300-\u036f]/g,''))
}
