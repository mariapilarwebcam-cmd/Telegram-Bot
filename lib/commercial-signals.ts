export const F_SCENES=['garden','bedroom','bathroom','sunset_beach','kitchen_intimacy','post_workout'] as const
export type CommercialSignal={v:1;fit:'yes'|'no'|'unknown';scene:typeof F_SCENES[number]|null;source:{turn:number;start:number;end:number}}
const patterns:Record<string,RegExp>={garden:/\b(jardin|garden|flores|flowers)\b/,bedroom:/\b(habitacion|bedroom|dormitorio)\b/,bathroom:/\b(bano|bathroom|ducha|shower)\b/,sunset_beach:/\b(playa|beach|mar|ocean)\b/,kitchen_intimacy:/\b(cocina|cooking|kitchen|cocinar)\b/,post_workout:/\b(gym|gimnasio|workout|entrenar)\b/}
export function validateCommercialSignal(x:any,turns:readonly {role:string;content:string}[]):CommercialSignal|undefined{
 if(!x||Object.keys(x).some(k=>!['v','fit','scene','source'].includes(k))||x.v!==1||!['yes','no','unknown'].includes(x.fit)||!(x.scene===null||F_SCENES.includes(x.scene))||!x.source||Object.keys(x.source).some(k=>!['turn','start','end'].includes(k)))return
 const s=x.source,t=turns[s.turn];if(!Number.isInteger(s.turn)||!t||t.role!=='user'||!Number.isInteger(s.start)||!Number.isInteger(s.end)||s.start<0||s.end<=s.start||s.end>t.content.length)return
 const quote=t.content.slice(s.start,s.end).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
 if(x.scene&&!patterns[x.scene].test(quote))return
 if(/\b(no|nunca|don't|dont|without|sin|not now|ahora no)\b/.test(t.content.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase())&&x.fit==='yes')return
 if(/\b(no|nunca|don't|dont|without|sin)\b/.test(quote)&&x.fit==='yes')return
 return x
}
export function fInstruction(nonce:string){return '\nAfter the normal dialogue append <F:'+nonce+'> then compact JSON {"v":1,"fit":"yes|no|unknown","scene":"garden|bedroom|bathroom|sunset_beach|kitchen_intimacy|post_workout|null","source":{"turn":0,"start":0,"end":1}}. Cite only a user turn in the provided conversation (zero-based excluding system); UTF16 offsets. No memory, inference of preferences, sensitive data or commercial claims. If inappropriate use fit=no. Maximum 384 UTF8 bytes. Dialogue first; no extra dialogue or offer in the appendix.'}
