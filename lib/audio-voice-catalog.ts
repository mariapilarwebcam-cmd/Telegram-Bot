// Server configuration only. No remote registration, cloning or identity selection by clients.
export const AUDIO_VOICE_CATALOG_VERSION=1
export const AUDIO_VOICE_PROFILES=Object.freeze({
 f_warm:{gender:'female',description:'Adult, warm, clear, soft and conversational'},
 f_bright:{gender:'female',description:'Adult, bright, agile and playfully energetic'},
 f_firm:{gender:'female',description:'Adult, composed, precise and firmly articulated'},
 f_reflective:{gender:'female',description:'Adult, expressive, measured and reflective'},
 m_warm:{gender:'male',description:'Adult, warm, clear, soft and conversational'},
 m_bright:{gender:'male',description:'Adult, bright, agile and playfully energetic'},
 m_firm:{gender:'male',description:'Adult, composed, resonant and firmly articulated'},
 m_reflective:{gender:'male',description:'Adult, expressive, measured and reflective'}
} as const)
export type VoiceProfile=keyof typeof AUDIO_VOICE_PROFILES
// Historical catalog v1: append a new version for reassignment; never edit this mapping.
const groupsV1:Readonly<Record<VoiceProfile,readonly string[]>>={
 f_warm:['chef','doctor','hairdresser','maid','neighbor','nurse','stepmom','yandere'],
 f_bright:['best_friends_gf','best_friends_sister','foot_fetish_girl','kitsune','model_student','schoolmate','stepsister','succubus','surfer_f','trainer','tsundere','witch'],
 f_firm:['boss','cyborg_assassin','goth_dom','model','secretary','teacher','werewolf_f','psycho'],
 f_reflective:['actor','elf','fallen_angel','musician','nun_fantasy','singer','vampire_lady','yoga_instructor'],
 m_warm:['angel_m','barber','chef','childhood_friend','doctor','firefighter','neighbor','stepdad','surfer_m'],
 m_bright:['basketball_player','best_friends_bf','best_friends_brother','mma_fighter','rapper','schoolmate','stepbrother','trainer','werewolf_m'],
 m_firm:['bodyguard','boss','ceo','dark_hunter','demon_lord','dragon_lord','incubus_lord','knight','oni_male','psycho','vampire_lord'],
 m_reflective:['actor','artist','elf_prince','musician','tattoo_artist','teacher','writer']
}
export const AUDIO_VOICE_ASSIGNMENTS_V1:Readonly<Record<string,VoiceProfile>>=Object.freeze(Object.fromEntries(Object.entries(groupsV1).flatMap(([profile,roles])=>roles.map(role=>[(profile.startsWith('f_')?'female_':'male_')+role,profile as VoiceProfile]))))
// Active admission catalog may advance independently of historical snapshot validation.
export const CHARACTER_VOICES=AUDIO_VOICE_ASSIGNMENTS_V1
export type VoiceBinding={voice_id:string;validated:boolean;rights:'synthetic'|'authorized';evidence_sha256:string}
export type VoiceReadiness={profile:VoiceProfile;status:'prepared'|'configured'|'validated';binding?:VoiceBinding}
export function characterVoice(gender:string,archetype:string):VoiceProfile{
 const profile=CHARACTER_VOICES[gender+'_'+archetype];if(!profile)throw Error('audio_voice_character_unavailable')
 return profile
}
export function voiceReadiness(profile:VoiceProfile,env:Record<string,string|undefined>=process.env):VoiceReadiness{
 if(!Object.hasOwn(AUDIO_VOICE_PROFILES,profile))throw Error('audio_voice_profile_invalid')
 const raw=env.AUDIO_VOICE_BINDINGS_JSON;if(!raw?.trim())return {profile,status:'prepared'}
 let config:any;try{config=JSON.parse(raw)}catch{throw Error('audio_voice_configuration_invalid')}
 if(config?.version!==1||!config.voices||typeof config.voices!=='object'||Array.isArray(config.voices)||Object.keys(config).some(k=>!['version','voices'].includes(k))||Object.keys(config.voices).some(k=>!Object.hasOwn(AUDIO_VOICE_PROFILES,k)))throw Error('audio_voice_configuration_invalid')
 // Distinct base profiles must not collapse to the same provider voice.
 const ids=new Set<string>()
 for(const candidate of Object.values(config.voices) as any[]){
  if(typeof candidate?.voice_id==='string'&&candidate.voice_id!==''){
   if(ids.has(candidate.voice_id))throw Error('audio_voice_configuration_invalid')
   ids.add(candidate.voice_id)
  }
 }
 const b=config.voices[profile];if(!b||b.voice_id==='')return {profile,status:'prepared'}
 if(typeof b.voice_id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(b.voice_id)||typeof b.validated!=='boolean'||!['synthetic','authorized'].includes(b.rights)||typeof b.evidence_sha256!=='string'||!/^[a-f0-9]{64}$/.test(b.evidence_sha256)||Object.keys(b).some(k=>!['voice_id','validated','rights','evidence_sha256'].includes(k)))throw Error('audio_voice_configuration_invalid')
 return {profile,status:b.validated?'validated':'configured',binding:{...b}}
}
export function configuredCharacterVoice(gender:string,archetype:string){
 const r=voiceReadiness(characterVoice(gender,archetype))
 if(!r.binding)throw Error('audio_voice_not_configured')
 return r as VoiceReadiness&{binding:VoiceBinding}
}
