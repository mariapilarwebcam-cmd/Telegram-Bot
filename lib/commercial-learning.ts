import {COMMERCIAL_POLICY as MEDIA_POLICY} from './commercial-policy'
import { createHash } from 'node:crypto'
import type { PhotoSQL } from '@/lib/photo-rights'
import { commercialEpoch,commercialEvidenceSQL } from '@/lib/commercial-events'
export const LEARNING_POLICY=Object.freeze({version:1,minIndependentPhotos:3,priorPhotos:8,minPoolAffinity:0.03})
export type TagEvidence={paid:number;vip:number;free:number;inventory:number;interest:number;rejection:number;exposures:number;independent:number;lastInterest:number;lastRejection:number;recentPaid:number;recentVip:number;recentFree:number;recentInventory:number}
export type CommercialLearning={tags:Map<string,TagEvidence>;projectionConsistent:boolean;source:'verified_events';version:1}
const emptyTag=():TagEvidence=>({paid:0,vip:0,free:0,inventory:0,interest:0,rejection:0,exposures:0,independent:0,lastInterest:0,lastRejection:0,recentPaid:0,recentVip:0,recentFree:0,recentInventory:0})
/** No counter alone is purchase evidence. Facts are scoped, new, alias-bound and financially corroborated for gems. */
export async function loadCommercialLearning(tx:PhotoSQL,scope:{userId:string;characterId:number},now=Math.floor(Date.now()/1000),afterEvent?:number):Promise<CommercialLearning|null>{
 const epoch=await commercialEpoch(tx);if(!epoch)return null
 const evidence= commercialEvidenceSQL(epoch,scope,now)
 const facts=afterEvent===undefined?evidence.sql:evidence.sql.replace('evidence AS (SELECT e.* FROM verified e WHERE',"evidence AS (SELECT e.* FROM verified e WHERE e.id>"+afterEvent+" AND e.created_at>="+(now-MEDIA_POLICY.learningDays*86400)+" AND (")+')',args=evidence.args
 const r=await tx.execute({sql:`${facts} SELECT j.value AS tag,e.kind,e.payment_mode,COUNT(DISTINCT e.photo_id) AS samples,
 COUNT(DISTINCT CASE WHEN e.created_at>=? THEN e.photo_id END) AS recent_samples,MAX(e.id) AS last_id
 FROM evidence e JOIN json_each(e.tags_json) j WHERE j.type='text' GROUP BY j.value,e.kind,e.payment_mode`,args:[...args,now-30*86400]})
 const tags=new Map<string,TagEvidence>(),projected=new Map<string,number>()
 for(const row of r.rows){const tag=String(row.tag);if(!/^[a-z0-9_:-]{1,80}$/i.test(tag))throw Error('commercial_learning_inconsistent')
  const n=Number(row.samples),recent=Number(row.recent_samples),last=Number(row.last_id);if(!Number.isSafeInteger(n)||n<0||!Number.isSafeInteger(recent)||recent<0||recent>n)throw Error('commercial_learning_inconsistent')
  const value=tags.get(tag)??emptyTag();tags.set(tag,value)
  if(row.kind==='acquisition_confirmed'){
   const mode=String(row.payment_mode),key=mode==='gems'?'paid':mode
   if(!['paid','vip','free','inventory'].includes(key))throw Error('commercial_learning_inconsistent')
   value[key as 'paid'|'vip'|'free'|'inventory']=n
   value[('recent'+key[0].toUpperCase()+key.slice(1)) as 'recentPaid'|'recentVip'|'recentFree'|'recentInventory']=recent
   projected.set(tag+':'+mode,n)
  }else if(row.kind==='interest_expressed'){value.interest=n;value.lastInterest=last;projected.set(tag+':interest',n)}
  else if(row.kind==='explicit_rejection'){value.rejection=n;value.lastRejection=last;projected.set(tag+':explicit_rejection',n)}
  else if(row.kind==='offer_shown')value.exposures=n // Observation is a denominator, never positive preference or inferred refusal.
 }
 // Independent CONTENT units, not tag count or repeated exposures. One photo cannot provide multiple units of confidence.
 const units=await tx.execute({sql:`${facts} SELECT j.value AS tag,COUNT(DISTINCT e.photo_id) AS n,COUNT(DISTINCT date(e.created_at,'unixepoch')) AS occasions FROM evidence e JOIN json_each(e.tags_json) j WHERE e.kind IN('acquisition_confirmed','interest_expressed') AND j.type='text' GROUP BY j.value`,args})
 for(const row of units.rows){const value=tags.get(String(row.tag));if(value)value.independent=afterEvent!==undefined&&Number(row.occasions)<MEDIA_POLICY.minOccasions?0:Math.min(Number(row.n),value.paid+value.vip+value.free+value.inventory+value.interest)}
 const projection=await tx.execute({sql:'SELECT tag,signal,sample_count FROM commercial_preferences WHERE user_id=? AND character_id=?',args:[scope.userId,scope.characterId]})
 let projectionConsistent=projection.rows.length===projected.size
 for(const row of projection.rows)if(projected.get(String(row.tag)+':'+String(row.signal))!==Number(row.sample_count))projectionConsistent=false
 return {tags,projectionConsistent,source:'verified_events',version:1}
}
export function commercialAffinity(learning:CommercialLearning|null,tags:readonly string[]){
 let affinity=0,explicit=false,confidence=0
 for(const tag of new Set(tags)){const v=learning?.tags.get(tag);if(!v)continue
  if(v.lastRejection>v.lastInterest)return {affinity:0,veto:true,explicit:false,confidence:0}
  const support=Math.min(v.independent,v.paid+v.vip+v.free+v.inventory+v.interest),c=support/(support+LEARNING_POLICY.priorPhotos)
  const paid=v.recentPaid+(v.paid-v.recentPaid)*0.5,vip=v.recentVip+(v.vip-v.recentVip)*0.5,free=v.recentFree+(v.free-v.recentFree)*0.5,inventory=v.recentInventory+(v.inventory-v.recentInventory)*0.5
  const statistical=support>=LEARNING_POLICY.minIndependentPhotos?c*(paid+0.3*vip+0.1*free+0.15*inventory)/(v.paid+v.vip+v.free+v.inventory+4):0
  const stated=v.lastInterest>v.lastRejection&&v.interest>0
  // Max across tags prevents adding many labels to the same photo from manufacturing confidence.
  affinity=Math.max(affinity,Math.min(1,(stated?0.8:0)+statistical));explicit ||= stated;confidence=Math.max(confidence,c)
 }
 return {affinity,veto:false,explicit,confidence}
}
export type CommercialExperiment={id:'off'|'copy-v1'|'reminder-holdout-v1';version:1;variant:'off'|'control'|'treatment'}
/** Manual, bounded allowlist only. Default OFF. No prices/rights changes or frequency-cap increases in any variant. */
export function commercialExperiment(scope:{userId:string;characterId:number},env:Readonly<Record<string,string|undefined>>=process.env):CommercialExperiment{
 const off:CommercialExperiment={id:'off',version:1,variant:'off'},id=env.COMMERCIAL_EXPERIMENT_ID
 const users=(env.COMMERCIAL_EXPERIMENT_USERS??'').split(',').map(x=>x.trim()).filter(Boolean)
 if(env.COMMERCIAL_EXPERIMENT_ENABLED!=='true'||!['copy-v1','reminder-holdout-v1'].includes(id??'')||!users.length||users.length>100||!users.includes(scope.userId))return off
 const byte=createHash('sha256').update(JSON.stringify([id,1,scope.userId,scope.characterId])).digest()[0]
 return {id:id as 'copy-v1'|'reminder-holdout-v1',version:1,variant:byte%2?'treatment':'control'}
}

/** Original generation cost is sunk: it is NOT an estimate of serving an existing photo. */
export function knownReuseCost(metadata:Record<string,unknown>){const cost=metadata.estimated_reuse_cost_microusd,basis=metadata.reuse_cost_basis;return Number.isSafeInteger(cost)&&Number(cost)>=0&&typeof basis==='string'&&/^[a-z0-9_:.-]{1,80}$/i.test(basis)?Number(cost):null}
