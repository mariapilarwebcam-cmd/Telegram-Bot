import {assertPolicyOutfit} from './content-policy'
import {poolWardrobeSchema,wardrobeOne,type WardrobeSQL} from './pool-wardrobe-schema'
import {resolveTurboOutfit} from './runware-turbo-outfits'
import {OUTFIT_OCCASIONS,WARDROBE_POLICY,wardrobeOccasion} from './visual-wardrobe-policy'
import {matchHash} from './photo-pool-matching'
export type WardrobeState={v:1;manual:string|null;manualSource:number;resolved:string|null;scene:string;visualRevision:number;source:'manual'|'automatic'|'normal'|'legacy';normalClothing?:string}
function decodeWardrobe(r:any){
 if(!r)return {revision:-1,state:null as WardrobeState|null}
 const s=JSON.parse(r.state_json)
 if(s.v!==1||Object.keys(s).some(k=>!['v','manual','manualSource','resolved','scene','visualRevision','source','normalClothing'].includes(k))||![s.manual,s.resolved].every(k=>k===null||typeof k==='string'&&k.length<=200)||!Number.isSafeInteger(s.manualSource)||!Number.isSafeInteger(s.visualRevision)||s.normalClothing!==undefined&&(typeof s.normalClothing!=='string'||s.normalClothing.length>400)||typeof s.scene!=='string'||s.scene.length>200||!['manual','automatic','normal','legacy'].includes(s.source))throw Error('wardrobe_state_invalid')
 return {revision:Number(r.revision),state:s as WardrobeState}
}
export async function readWardrobe(db:WardrobeSQL,owner:string,character:number){
 return decodeWardrobe(await wardrobeOne(db,'SELECT w.* FROM visual_wardrobe_states w JOIN user_characters c ON c.id=w.character_id AND c.telegram_id=w.user_id WHERE w.user_id=? AND w.character_id=?',[owner,character]))
}
async function write(db:WardrobeSQL,owner:string,character:number,revision:number,state:WardrobeState){
 const json=JSON.stringify(state);if(new TextEncoder().encode(json).length>WARDROBE_POLICY.stateBytes)throw Error('wardrobe_capacity')
 if(revision===-1){const r=await db.execute({sql:'INSERT OR IGNORE INTO visual_wardrobe_states(user_id,character_id,state_json) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM user_characters WHERE id=? AND telegram_id=?)',args:[owner,character,json,character,owner]});if(r.rowsAffected!==1)throw Error('wardrobe_conflict')}
 else{const r=await db.execute({sql:'UPDATE visual_wardrobe_states SET state_json=?,revision=revision+1 WHERE user_id=? AND character_id=? AND revision=?',args:[json,owner,character,revision]});if(r.rowsAffected!==1)throw Error('wardrobe_conflict')}
}
export async function recordManualWardrobe(tx:WardrobeSQL,owner:string,character:number,outfit:string){
 if(!await poolWardrobeSchema(tx))return false
 const c=await wardrobeOne(tx,'SELECT owned_outfits FROM user_characters WHERE id=? AND telegram_id=?',[character,owner])
 if(!c||!JSON.parse(c.owned_outfits??'[]').includes(outfit))throw Error('wardrobe_not_owned')
 const old=await readWardrobe(tx,owner,character),latest=await wardrobeOne(tx,'SELECT COALESCE(MAX(id),0) n FROM conversation_history WHERE telegram_id=? AND character_id=?',[owner,character])
 await write(tx,owner,character,old.revision,{v:1,manual:outfit,manualSource:Number(latest.n),resolved:outfit,scene:'',visualRevision:-1,source:'manual'});return true
}
export type WardrobeResolution={enabled:boolean;revision:number;outfit:string|null;prompt:string|null;state:WardrobeState|null;proof:string;authority?:string;continuesClothing?:boolean}
export async function resolveWardrobe(tx:WardrobeSQL,x:{owner:string;character:any;level:number;scene:string;explicitClothing:boolean;normalClothing?:string;explicitSource?:number;visualRevision?:number;preferEquipped?:boolean;continueClothing?:boolean;quotaClothing?:{value?:string}}):Promise<WardrobeResolution>{
 const c=x.character,key=Number(c.id),fallback={enabled:false,revision:-1,outfit:c.equipped_outfit??null,prompt:null,state:null,proof:''}
 if(!await poolWardrobeSchema(tx))return fallback
 if(!await wardrobeOne(tx,'SELECT id FROM user_characters WHERE id=? AND telegram_id=?',[key,x.owner]))throw Error('wardrobe_owner_invalid')
 const owned:unknown=JSON.parse(c.owned_outfits??'[]')
 if(!Array.isArray(owned)||owned.some(k=>typeof k!=='string')||owned.length>1000)throw Error('wardrobe_owned_invalid')
 const rows=owned.length?(await tx.execute({sql:'SELECT id,prompt_tag FROM gacha_outfits WHERE id IN ('+owned.map(()=>'?').join(',')+') ORDER BY id',args:owned})).rows:[]
 const old=await readWardrobe(tx,x.owner,key),scene=matchHash(x.scene),occasion=wardrobeOccasion(x.scene)
 const compatible=(id:string)=>{
  const row=rows.find((r:any)=>r.id===id);if(!row)return false
  try{resolveTurboOutfit({gender:c.gender,level:x.level,outfitKey:id,outfitPrompt:row.prompt_tag});return true}catch{return false}
 }
 let selected:string|null=null,source:WardrobeState['source']='normal'
 // A valid later clothing request beats manual selection. Unknown provenance is conservative.
 const equipped=x.preferEquipped&&(old.state?.manual??(!old.state?c.equipped_outfit:null))
 const gifted=x.preferEquipped&&!old.state&&equipped?await wardrobeOne(tx,'SELECT outfit_key FROM gift_events WHERE user_id=? AND character_id=? ORDER BY id DESC LIMIT 1',[x.owner,key]):null
 const priorityOutfit=typeof equipped==='string'&&gifted?.outfit_key!==equipped&&compatible(equipped)?equipped:null
 const explicit=x.explicitClothing&&(!old.state?.manual||(x.explicitSource??0)>old.state.manualSource)
 if(priorityOutfit){selected=priorityOutfit;source=old.state?.manual?'manual':'legacy'}
 else if(!explicit){
  if(old.state?.manual&&compatible(old.state.manual)){selected=old.state.manual;source='manual'}
  else if(old.state?.scene===scene&&old.state.resolved&&compatible(old.state.resolved)){selected=old.state.resolved;source=old.state.source}
  else{
   const lastGift=!old.state&&c.equipped_outfit?await wardrobeOne(tx,'SELECT outfit_key FROM gift_events WHERE user_id=? AND character_id=? ORDER BY id DESC LIMIT 1',[x.owner,key]):null
   if(!old.state&&c.equipped_outfit&&lastGift?.outfit_key!==c.equipped_outfit&&compatible(c.equipped_outfit)){selected=c.equipped_outfit;source='legacy'}
   else{
    const contextual=rows.filter((r:any)=>compatible(String(r.id))&&OUTFIT_OCCASIONS[String(r.id)]?.includes(occasion)).sort((a:any,b:any)=>String(a.id).localeCompare(String(b.id)))
    if(contextual[0]){selected=String(contextual[0].id);source='automatic'}
   }
  }
 }
 const continuesClothing=!!(!selected&&!explicit&&old.state?.scene===scene&&old.state.visualRevision===(x.visualRevision??-1)&&(old.state.normalClothing||x.preferEquipped&&!old.state.resolved)&&x.continueClothing!==false)
 const normalClothing=x.quotaClothing?x.quotaClothing.value:x.normalClothing&&continuesClothing?old.state?.normalClothing:x.normalClothing
 const state:WardrobeState={v:1,manual:old.state?.manual??null,manualSource:old.state?.manualSource??0,resolved:selected,scene,visualRevision:x.visualRevision??-1,source,...(!selected&&normalClothing?{normalClothing}:{})}
 if(state.normalClothing)try{assertPolicyOutfit(x.level,state.normalClothing)}catch{state.normalClothing=x.normalClothing}
 const proof=matchHash([old.revision,owned,c.equipped_outfit??null,rows.map((r:any)=>[r.id,r.prompt_tag]),state])
 return {authority:matchHash([owned,c.equipped_outfit??null,rows.map((r:any)=>[r.id,r.prompt_tag])]),enabled:true,...(x.preferEquipped?{continuesClothing}:{}),revision:old.revision,outfit:selected,prompt:selected?String(rows.find((r:any)=>r.id===selected).prompt_tag):null,state,proof}
}
export async function assertWardrobeFresh(tx:WardrobeSQL,owner:string,character:number,resolution:WardrobeResolution){
 if(!resolution.enabled)return
 if(!await poolWardrobeSchema(tx))throw Error('wardrobe_unavailable')
 const transaction=tx as WardrobeSQL&{commit?:unknown;rollback?:unknown}
 const atomic=typeof transaction.commit==='function'&&typeof transaction.rollback==='function'
 const c=await wardrobeOne(tx,atomic?
  'SELECT c.owned_outfits,c.equipped_outfit,w.revision,w.state_json FROM user_characters c LEFT JOIN visual_wardrobe_states w ON w.character_id=c.id AND w.user_id=c.telegram_id WHERE c.id=? AND c.telegram_id=?':
  'SELECT owned_outfits,equipped_outfit FROM user_characters WHERE id=? AND telegram_id=?',[character,owner])
 if(!c)throw Error('wardrobe_owner_invalid')
 const owned=JSON.parse(c.owned_outfits??'[]')
 const rows=owned.length?(await tx.execute({sql:'SELECT id,prompt_tag FROM gacha_outfits WHERE id IN ('+owned.map(()=>'?').join(',')+') ORDER BY id',args:owned})).rows:[]
 if(resolution.authority!==matchHash([owned,c.equipped_outfit??null,rows.map((r:any)=>[r.id,r.prompt_tag])]))throw Error('wardrobe_context_changed')
 const current=atomic?decodeWardrobe(c.state_json===null?null:c):await readWardrobe(tx,owner,character)
 if(current.revision!==resolution.revision)throw Error('wardrobe_conflict')
 if(resolution.outfit){
  // Only an actual open transaction can reuse its already-read ownership snapshot.
  // Plain SQL clients retain the final independent ownership check.
  const currentOwned=atomic?owned:JSON.parse((await wardrobeOne(tx,'SELECT owned_outfits FROM user_characters WHERE id=? AND telegram_id=?',[character,owner]))?.owned_outfits??'[]')
  if(!currentOwned.includes(resolution.outfit))throw Error('wardrobe_not_owned')
 }
}
export async function publishWardrobe(tx:WardrobeSQL,owner:string,character:number,resolution:WardrobeResolution){
 await assertWardrobeFresh(tx,owner,character,resolution)
 if(resolution.enabled&&resolution.state)await write(tx,owner,character,resolution.revision,resolution.state)
}
