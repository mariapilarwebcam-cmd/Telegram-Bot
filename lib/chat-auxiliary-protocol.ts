import {splitNarrative} from './narrative-memory-protocol'
import {validateCommercialSignal,type CommercialSignal} from './commercial-signals'
export function splitChatAuxiliary(raw:string,turns:readonly {role:string;content:string}[],dNonce?:string,fNonce?:string){
 const marker=/```(?:json)?\s*(?=<[DF]|\{\s*"(?:v|through|ops|fit|scene)"\s*:)|<[DF]|<\s*$|\n\s*\{\s*"(?:v|through|ops|fit|scene)"\s*:/gi
 const matches=[...raw.matchAll(marker)],cut=matches[0]?.index??raw.length
 const reply=raw.slice(0,cut).trim();let d:ReturnType<typeof splitNarrative>['delta'],f:CommercialSignal|undefined
 for(let i=0;i<matches.length;i++){
  const segment=raw.slice(matches[i].index!,matches[i+1]?.index??raw.length)
  if(dNonce&&segment.startsWith('<D:'+dNonce+'>'))d=splitNarrative(segment,dNonce).delta
  if(fNonce&&segment.startsWith('<F:'+fNonce+'>')){
   const json=segment.slice(('<F:'+fNonce+'>').length).trim()
   if(new TextEncoder().encode(json).length>384)continue
   try{const x=JSON.parse(json);if(JSON.stringify(x)===json)f=validateCommercialSignal(x,turns)}catch{/* Optional hints fail closed. */}
  }
 }
 return {reply,delta:d,commercial:f}
}
