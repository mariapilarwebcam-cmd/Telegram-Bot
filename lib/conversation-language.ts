import {readLinguisticPreferences,preferredVoice,type LinguisticPreferences} from './linguistic-preferences'
import type {VocalGender} from './audio-launch-catalog'
export function conversationStyle(p:LinguisticPreferences,gender:VocalGender){
 const voice=preferredVoice(p,gender)
 return voice.id==='es_es_female'||voice.id==='es_es_male'?'Usa un español peninsular natural y moderado, sin exagerar regionalismos ni imponerlos en cada mensaje. Conserva la personalidad individual.':''
}
export async function resolveConversationLanguage(db:Parameters<typeof readLinguisticPreferences>[0],owner:string,gender:VocalGender,legacyLanguage:unknown){
 const state=await readLinguisticPreferences(db,owner,legacyLanguage)
 return {...state,language:state.preferences.language,voice:preferredVoice(state.preferences,gender),instruction:conversationStyle(state.preferences,gender)}
}
