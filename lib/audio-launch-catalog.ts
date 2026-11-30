// Server-only launch configuration. Provider identifiers never belong in public options.
export type ConversationLanguage='es'|'en'
export type VocalGender='female'|'male'
export const LAUNCH_MODEL='ResembleAI/chatterbox-multilingual' as const
const rows=[
 ['es_female_03','es','female',1,'01yk7gp5zag9l7otgrbn',0.4,0.3,0.8,777],
 ['es_latam_female','es','female',2,'ptxqxe2ist8r5yjy7kfc',0.3,0.7,0.7,123],
 ['es_es_female','es','female',3,'kylfnb4s9em3rjrvz3vf',0.3,0.5,0.9,123],
 ['es_male_03','es','male',1,null,0.4,0.3,0.8,777],
 ['es_latam_male','es','male',2,'pb5mai35nhjwsuc1u8j0',0.3,0.5,0.9,123],
 ['es_es_male','es','male',3,'hg23dmmdwyywne2kuoyo',0.3,0.5,0.9,123],
 ['en_female_02','en','female',1,'q8cyk1xownjipkpr7dl5',0.5,0.5,0.9,777],
 ['en_us_female','en','female',2,'6gcxshm8n514wkfjuqxr',0.3,0.7,0.9,123],
 ['en_male_02','en','male',1,null,0.5,0.3,0.8,777],
 ['en_us_male','en','male',2,'890r7hwlp4ol1u4zntg7',0.4,0.5,0.9,123],
] as const
export const AUDIO_LAUNCH_CATALOG_V1=Object.freeze(rows.map(([id,language,gender,order,voice_id,exaggeration,cfg,temperature,seed])=>Object.freeze({
 id,language,gender,order,default:order===1,type:id==='es_male_03'||id==='en_male_02'?'generic' as const:'custom' as const,
 ...(voice_id?{voice_id}:{}),provider:'deepinfra' as const,model:LAUNCH_MODEL,
 providerName:id==='es_es_female'?'es_es_female_v2':id,available:true,quality:'owner-approved' as const,
 commercialAuthorization:'unverified' as const,authorizationEvidence:null,
 synthesis:Object.freeze({exaggeration,cfg,temperature,seed,top_p:0.95,min_p:0,repetition_penalty:1,top_k:1000,response_format:'wav' as const})
})))
export const AUDIO_LAUNCH_CATALOG=AUDIO_LAUNCH_CATALOG_V1
export type LaunchVoice=typeof AUDIO_LAUNCH_CATALOG[number]
export function launchVoice(language:ConversationLanguage,gender:VocalGender,id?:string):LaunchVoice{
 const v=AUDIO_LAUNCH_CATALOG.find(v=>v.language===language&&v.gender===gender&&(id===undefined?v.default:v.id===id))
 if(!v||!v.available||v.quality!=='owner-approved'||v.type==='custom'&&(typeof v.voice_id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(v.voice_id)))throw Error('audio_voice_selection_invalid')
 if(v.type==='generic'&&!['es_male_03','en_male_02'].includes(v.id))throw Error('audio_voice_selection_invalid')
 return v
}
export function publicVoiceOptions(){return AUDIO_LAUNCH_CATALOG.filter(v=>v.available&&v.quality==='owner-approved').map(({id,language,gender,order,default:d})=>({id,language,gender,order,default:d}))}
