import {createHash} from 'node:crypto'
import {WARDROBE_POLICY} from './visual-wardrobe-policy'
export const MATCH_FIELDS=['scene','clothing','pose','expression','lighting','camera','hairstyle'] as const
export type PoolMatchDescriptor={v:1;character:string;contract:string;level:number;face:number;outfit:string|null;fields:Record<string,string>;hard:string[];private:boolean}
export const matchHash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
export function validPoolMatch(x:any):x is PoolMatchDescriptor{
 return !!x&&Object.keys(x).every(k=>['v','character','contract','level','face','outfit','fields','hard','private'].includes(k))&&x.v===1&&/^(female|male)_[a-z0-9_]+$/.test(x.character)&&/^[a-f0-9]{64}$/.test(x.contract)&&Number.isInteger(x.level)&&x.level>=1&&x.level<=5&&Number.isInteger(x.face)&&x.face>=1&&x.face<=5&&(x.outfit===null||typeof x.outfit==='string'&&x.outfit.length<=200)&&typeof x.private==='boolean'&&x.fields&&Object.keys(x.fields).every(k=>MATCH_FIELDS.includes(k as any)&&typeof x.fields[k]==='string'&&x.fields[k].length<=400)&&Array.isArray(x.hard)&&x.hard.length<=7&&new Set(x.hard).size===x.hard.length&&x.hard.every((k:any)=>MATCH_FIELDS.includes(k)&&typeof x.fields[k]==='string')&&new TextEncoder().encode(JSON.stringify(x)).length<=2048
}
export function poolMatchDescriptor(x:{character:string;profile:any;compositorVersion:number;level:number;face:number;identity:any;phoneCapture?:1;fields:Record<string,string>;hard:readonly string[];outfit?:string|null;private:boolean}):PoolMatchDescriptor{
 const p=x.profile,d:PoolMatchDescriptor={v:1,character:x.character,contract:matchHash(['runware','text-lora-only-v'+x.compositorVersion,p.model,p.version,p.identity.model,p.identity.trigger,p.identity.weight,p.steps,p.CFGScale,p.width,p.height,x.compositorVersion,x.identity,...(x.phoneCapture?[['phone_capture',x.phoneCapture]]:[])]),level:x.level,face:x.face,outfit:x.outfit??null,fields:{...x.fields},hard:[...new Set(x.hard)].filter(k=>!!x.fields[k]).sort(),private:x.private}
 if(!validPoolMatch(d))throw Error('pool_match_descriptor_invalid')
 return Object.freeze(d)
}
export function poolMatchCompatible(request:PoolMatchDescriptor,candidate:PoolMatchDescriptor){
 return validPoolMatch(request)&&validPoolMatch(candidate)&&!request.private&&!candidate.private&&request.character===candidate.character&&request.contract===candidate.contract&&request.level===candidate.level&&request.face===candidate.face&&request.outfit===candidate.outfit&&request.hard.every(k=>request.fields[k]===candidate.fields[k])
}
export function poolMatchDiversity(candidate:PoolMatchDescriptor,recent:readonly PoolMatchDescriptor[]){
 return recent.reduce((n,r)=>n+MATCH_FIELDS.filter(k=>candidate.fields[k]&&candidate.fields[k]===r.fields[k]).length,0)
}
export const poolEquivalence=(d:PoolMatchDescriptor)=>matchHash([d.contract,d.character,d.level,d.face,d.outfit,MATCH_FIELDS.map(k=>[k,d.fields[k]??null])])

type PhotoHistorySQL={execute(q:{sql:string;args:(string|number)[]}):Promise<{rows:Record<string,unknown>[]}>}
export async function recentPhotoPresentations(db:PhotoHistorySQL,owner:string,character:string){
 // Rights point to the canonical asset (gender_archetype). The display row's
 // legacy character_key (archetype_gender) is never used for this lookup.
 const {rows}=await db.execute({sql:`SELECT p.metadata_json,p.category FROM photo_access_grants g JOIN photo_assets p ON p.id=g.photo_id
  WHERE g.user_id=? AND p.character_key=? AND json_type(p.metadata_json,'$.poolMatch')='object'
  ORDER BY g.rowid DESC LIMIT ?`,args:[owner,character,WARDROBE_POLICY.recentPhotos]})
 return rows.flatMap(row=>{
  const d=JSON.parse(String(row.metadata_json)).poolMatch
  return validPoolMatch(d)&&d.character===character?[{...d,private:d.private||row.category!=='reusable'}]:[]
 })
}

export function repeatsPhotoPresentation(candidate:PoolMatchDescriptor,prior:PoolMatchDescriptor,fixed:readonly string[]){
 const comparable=MATCH_FIELDS.filter(k=>k!=='hairstyle'&&!fixed.includes(k)&&candidate.fields[k]&&prior.fields[k])
 const equal=comparable.filter(k=>candidate.fields[k]===prior.fields[k]).length
 return equal>=3&&comparable.length-equal<3
}
