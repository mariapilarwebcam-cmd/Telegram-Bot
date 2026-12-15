'use client'
import {useEffect,useRef,useState} from 'react'
import {useUser} from '@/lib/UserContext'
import {getTranslations} from '@/lib/i18n'
import {tgFetch} from '@/lib/telegram-fetch'
import type {LinguisticPreferences} from '@/lib/linguistic-preferences'
import {ConversationStyleField} from './ConversationStylePreference'
import {effectiveConversationStyle,NATURAL_CONVERSATION_ENABLED,type ConversationStyle} from '@/lib/conversation-style'
type Option={id:string;language:'es'|'en';gender:'female'|'male';order:number;default:boolean}
type State={preferences:LinguisticPreferences;options:Option[]}
export function validVoicePreferenceResponse(data:any):data is State&{ok:true}{
 if(!data||data.ok!==true||!Array.isArray(data.options)||!data.options.length||!data.preferences)return false
 const p=data.preferences
 if(!['es','en'].includes(p.language)||!Number.isSafeInteger(p.revision)||p.revision<0||Object.keys(p).sort().join(',')!=='en_female,en_male,es_female,es_male,language,revision')return false
 if(data.options.some((o:any)=>!o||Object.keys(o).sort().join(',')!=='default,gender,id,language,order'||typeof o.id!=='string'||!/^[a-z0-9_]{1,64}$/.test(o.id)||!['es','en'].includes(o.language)||!['female','male'].includes(o.gender)||!Number.isSafeInteger(o.order)||o.order<1||typeof o.default!=='boolean'))return false
 if(new Set(data.options.map((o:Option)=>o.id)).size!==data.options.length)return false
 return ['es','en'].every(language=>['female','male'].every(gender=>data.options.some((o:Option)=>o.id===p[language+'_'+gender]&&o.language===language&&o.gender===gender)))
}
export default function LanguageVoicePreferences({onPendingChange,onComplete}:{onPendingChange?:(pending:boolean)=>void;onComplete?:(value:{style:ConversationStyle;linguistic:LinguisticPreferences})=>Promise<boolean>}){
 const {user,sessionVersion,lang}=useUser(),t=getTranslations(lang),owner=user?.telegram_id
 const [state,setState]=useState<State|null>(null),[draft,setDraft]=useState<LinguisticPreferences|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(false),[saved,setSaved]=useState(false),[reloadRequired,setReloadRequired]=useState(false)
 const epoch=useRef(0),flight=useRef(false),identity=useRef({owner,sessionVersion}),stateScope=useRef<{owner:string|undefined;sessionVersion:number}|null>(null)
 const [style,setStyle]=useState<ConversationStyle>(()=>effectiveConversationStyle(undefined))
 if(identity.current.owner!==owner||identity.current.sessionVersion!==sessionVersion){identity.current={owner,sessionVersion};epoch.current++;flight.current=false}
 const currentScope=stateScope.current?.owner===owner&&stateScope.current?.sessionVersion===sessionVersion
 const dirty=currentScope&&!!draft&&!!state&&JSON.stringify(draft)!==JSON.stringify(state.preferences)
 useEffect(()=>{onPendingChange?.(busy||dirty);return()=>onPendingChange?.(false)},[busy,dirty,onPendingChange])
 async function load(){
  if(!owner||flight.current)return
  const token=epoch.current;flight.current=true;setBusy(true);setError(false);setSaved(false)
  try{const r=await tgFetch(onComplete?'/api/onboarding':'/api/linguistic-preferences',{cache:'no-store'}),data=await r.json();if(!r.ok||!validVoicePreferenceResponse(data))throw Error('unavailable');if(token===epoch.current){stateScope.current={owner,sessionVersion};setState(data);setDraft(data.preferences);setReloadRequired(false)}}
  catch{if(token===epoch.current){setError(true);setReloadRequired(true)}}finally{if(token===epoch.current){flight.current=false;setBusy(false)}}
 }
 useEffect(()=>{setState(null);setDraft(null);setStyle(effectiveConversationStyle(undefined));setReloadRequired(false);void load();return()=>{epoch.current++;flight.current=false}},[owner,sessionVersion])
 async function save(){
  if(!draft||(!dirty&&!onComplete)||reloadRequired||flight.current)return
  const token=epoch.current,submitted={...draft};flight.current=true;setBusy(true);setError(false);setSaved(false)
  try{if(onComplete){if(!await onComplete({style,linguistic:submitted}))throw Error('unconfirmed');return}
   const r=await tgFetch('/api/linguistic-preferences',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(submitted)}),data=await r.json();if(!r.ok||!validVoicePreferenceResponse(data)||data.preferences.revision!==submitted.revision+1||Object.entries(submitted).some(([k,v])=>k!=='revision'&&data.preferences[k as keyof LinguisticPreferences]!==v))throw Error('unconfirmed');if(token===epoch.current){setState(data);setDraft(data.preferences);setSaved(true)}}
  catch{if(token===epoch.current){setError(true);setReloadRequired(true)}}finally{if(token===epoch.current){flight.current=false;setBusy(false)}}
 }
 const change=(key:keyof LinguisticPreferences,value:string)=>{if(draft&&!busy&&!reloadRequired){setDraft({...draft,[key]:value});setSaved(false)}}
 const selectStyle={width:'100%',padding:12,borderRadius:12,background:'#171225',color:'#f5f0ff',border:'1px solid #66517e',marginTop:8}
 const buttonStyle={padding:'10px 14px',borderRadius:12,border:'1px solid rgba(168,85,247,0.3)',background:'rgba(168,85,247,0.12)',color:'#e9d5ff',fontFamily:'inherit',marginTop:16}
 return <section style={{padding:'24px 16px 0'}} aria-label={t.languageVoicesTitle}><h2 style={{fontSize:16,color:'#c4b5fd'}}>{t.languageVoicesTitle}</h2>
 {currentScope&&draft&&state&&<><label>{t.conversationLanguage}<select style={selectStyle} value={draft.language} disabled={busy||reloadRequired} onChange={e=>change('language',e.target.value)}><option value="es">{lang==='es'?'Español':'Spanish'}</option><option value="en">{lang==='es'?'Inglés':'English'}</option></select></label>
 {(['female','male'] as const).map(gender=><label key={gender} style={{display:'block',marginTop:12}}>{gender==='female'?t.femaleVoice:t.maleVoice}<select style={selectStyle} disabled={busy||reloadRequired} value={draft[(draft.language+'_'+gender) as keyof LinguisticPreferences]} onChange={e=>change((draft.language+'_'+gender) as keyof LinguisticPreferences,e.target.value)}>{state.options.filter(o=>o.language===draft.language&&o.gender===gender).sort((a,b)=>a.order-b.order).map(o=><option key={o.id} value={o.id}>{gender==='female'?t.femaleVoice:t.maleVoice} {o.order}{o.default?' ('+t.voiceDefault+')':''}</option>)}</select></label>)}
 {onComplete&&NATURAL_CONVERSATION_ENABLED&&<ConversationStyleField lang={lang} value={style} onChange={setStyle} disabled={busy||reloadRequired}/>}
 <button type="button" disabled={busy||(!dirty&&!onComplete)||reloadRequired} onClick={()=>void save()} style={buttonStyle}>{onComplete?(lang==='es'?'Completar registro':'Finish registration'):t.saveVoices}</button></>}
 {busy&&<p role="status">{t.loading}</p>}{saved&&<p role="status">{t.voicesSaved}</p>}{error&&<p role="alert">{t.voicesError}</p>}
 <button type="button" disabled={busy} onClick={()=>void load()} style={buttonStyle}>{t.reloadVoices}</button>
 </section>
}
