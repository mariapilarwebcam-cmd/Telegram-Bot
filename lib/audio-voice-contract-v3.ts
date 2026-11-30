import {AUDIO_LAUNCH_CATALOG_V1,LAUNCH_MODEL,type LaunchVoice} from './audio-launch-catalog'
// Frozen contract archive: do not replace with future active catalogs.
const ARCHIVE_V3=Object.freeze(Object.fromEntries(AUDIO_LAUNCH_CATALOG_V1.map(v=>[v.id,v])))
export type AudioVoiceSnapshotV3=Readonly<{version:3;renderVersion:3;catalogVersion:1;voice:Readonly<{id:string;language:'es'|'en';gender:'female'|'male';type:'custom'|'generic'}>;line:Readonly<{provider:'openrouter';model:'deepseek/deepseek-v4-flash-0731'}>;tts:Readonly<{provider:'deepinfra';model:typeof LAUNCH_MODEL;voice_id?:string;exaggeration:number;cfg:number;temperature:number;seed:number;top_p:number;min_p:number;repetition_penalty:number;top_k:number;response_format:'wav'}>}>
export function launchVoiceSnapshot(v:LaunchVoice):AudioVoiceSnapshotV3{
 const s=Object.freeze({version:3 as const,renderVersion:3 as const,catalogVersion:1 as const,voice:Object.freeze({id:v.id,language:v.language,gender:v.gender,type:v.type}),line:Object.freeze({provider:'openrouter' as const,model:'deepseek/deepseek-v4-flash-0731' as const}),tts:Object.freeze({provider:'deepinfra' as const,model:LAUNCH_MODEL,...(v.type==='custom'?{voice_id:v.voice_id}:{}),...v.synthesis})})
 assertAudioVoiceSnapshotV3(s);return s
}
const keys=(o:any,names:string[])=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===names.sort().join(',')
export function assertAudioVoiceSnapshotV3(s:any):asserts s is AudioVoiceSnapshotV3{
 const v=s?.voice&&Object.hasOwn(ARCHIVE_V3,s.voice.id)?ARCHIVE_V3[s.voice.id]:undefined
 if(!v||!keys(s,['version','renderVersion','catalogVersion','voice','line','tts'])||s.version!==3||s.renderVersion!==3||s.catalogVersion!==1||!keys(s.voice,['id','language','gender','type'])||s.voice.language!==v.language||s.voice.gender!==v.gender||s.voice.type!==v.type||!keys(s.line,['provider','model'])||s.line.provider!=='openrouter'||s.line.model!=='deepseek/deepseek-v4-flash-0731'||!keys(s.tts,['provider','model',...Object.keys(v.synthesis),...(v.type==='custom'?['voice_id']:[])])||s.tts.provider!=='deepinfra'||s.tts.model!==v.model||v.type==='custom'&&s.tts.voice_id!==v.voice_id||Object.entries(v.synthesis).some(([k,value])=>s.tts[k]!==value))throw Error('audio_provider_snapshot_changed')
}
export function launchVocalPayload(s:AudioVoiceSnapshotV3,text:string,language:'es'|'en',exaggeration:number){
 assertAudioVoiceSnapshotV3(s)
 if(language!==s.voice.language||exaggeration!==s.tts.exaggeration||!text.trim()||text.length>320)throw Error('audio_provider_invalid_input')
 const {provider:_provider,model:_model,...parameters}=s.tts
 // Official ChatterboxTextToSpeechIn: language_id and response_format, not UI labels.
 return {text,language_id:language,...parameters}
}
