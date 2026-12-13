import {configuredCharacterVoice,AUDIO_VOICE_ASSIGNMENTS_V1,AUDIO_VOICE_CATALOG_VERSION,type VoiceProfile,type VoiceBinding} from './audio-voice-catalog'
export const AUDIO_RENDER_VERSION=2
export const AUDIO_TTS_MODEL='ResembleAI/chatterbox-multilingual' as const
export const AUDIO_LINE_MODEL='deepseek/deepseek-v4-flash-0731'
export const AUDIO_OPERATION_WINDOW_MS=45_000
export const AUDIO_RENDER_POLICY=Object.freeze({maxTokens:650,memoryTokens:96,maxCharsLow:240,maxCharsHigh:320,exaggeration:0.5,cfg:0.5,temperature:0.8,publishedUSDPerMillionCharacters:1})
export type AudioVoiceSnapshot=Readonly<{
 version:2;line:Readonly<{provider:'openrouter';model:typeof AUDIO_LINE_MODEL}>;
 tts:Readonly<{provider:'deepinfra';model:typeof AUDIO_TTS_MODEL;voice_id:string;exaggeration:number;cfg:number;temperature:number}>;
 voice:Readonly<{catalogVersion:1;characterKey:string;profile:VoiceProfile;rights:VoiceBinding['rights'];evidence_sha256:string;validated:boolean}>;
 renderVersion:2
}>
export function newAudioVoiceSnapshot(gender:string,archetype:string):AudioVoiceSnapshot{
 const r=configuredCharacterVoice(gender,archetype)
 return Object.freeze({version:2,line:Object.freeze({provider:'openrouter',model:AUDIO_LINE_MODEL}),tts:Object.freeze({provider:'deepinfra',model:AUDIO_TTS_MODEL,voice_id:r.binding.voice_id,exaggeration:AUDIO_RENDER_POLICY.exaggeration,cfg:AUDIO_RENDER_POLICY.cfg,temperature:AUDIO_RENDER_POLICY.temperature}),voice:Object.freeze({catalogVersion:AUDIO_VOICE_CATALOG_VERSION,characterKey:gender+'_'+archetype,profile:r.profile,rights:r.binding.rights,evidence_sha256:r.binding.evidence_sha256,validated:r.status==='validated'}),renderVersion:2})
}
// Frozen v2 contract. Future render/model/catalog changes require another contract;
 // they must not alter replay validation of an already admitted operation.
const HISTORICAL_V2=Object.freeze({lineModel:'deepseek/deepseek-v4-flash-0731',ttsModel:'ResembleAI/chatterbox-multilingual',assignments:AUDIO_VOICE_ASSIGNMENTS_V1})
export function assertAudioVoiceSnapshot(s:any):asserts s is AudioVoiceSnapshot{
 if(!s||s.version!==2||s.renderVersion!==2||Object.keys(s).some(k=>!['version','line','tts','voice','renderVersion'].includes(k))||s.line?.provider!=='openrouter'||s.line.model!==HISTORICAL_V2.lineModel||Object.keys(s.line).some(k=>!['provider','model'].includes(k))||s.tts?.provider!=='deepinfra'||s.tts.model!==HISTORICAL_V2.ttsModel||typeof s.tts.voice_id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(s.tts.voice_id)||s.tts.exaggeration!==0.5||s.tts.cfg!==0.5||s.tts.temperature!==0.8||Object.keys(s.tts).some(k=>!['provider','model','voice_id','exaggeration','cfg','temperature'].includes(k))||s.voice?.catalogVersion!==1||typeof s.voice.validated!=='boolean'||!Object.hasOwn(HISTORICAL_V2.assignments,s.voice.characterKey)||HISTORICAL_V2.assignments[s.voice.characterKey]!==s.voice.profile||!['synthetic','authorized'].includes(s.voice.rights)||typeof s.voice.evidence_sha256!=='string'||!/^[a-f0-9]{64}$/.test(s.voice.evidence_sha256)||Object.keys(s.voice).some(k=>!['catalogVersion','characterKey','profile','rights','evidence_sha256','validated'].includes(k)))throw Error('audio_provider_snapshot_changed')
 // Deliberately validate the frozen snapshot, never today's environment binding.
}
export function vocalPayload(s:AudioVoiceSnapshot,text:string,language:'es'|'en',exaggeration:number){
 assertAudioVoiceSnapshot(s)
 if(exaggeration!==s.tts.exaggeration||!['es','en'].includes(language)||!text.trim()||text.length>320)throw Error('audio_provider_invalid_input')
 return {text,language,voice_id:s.tts.voice_id,exaggeration,cfg:s.tts.cfg,temperature:s.tts.temperature}
}
