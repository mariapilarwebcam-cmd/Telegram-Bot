import {mediaSchema,mediaOwner,mediaOne} from './commercial-media-schema'
import type {MediaSQL} from './commercial-media-schema'
// Read-only internal reporting. No conversion forecasts, exchange-rate assumptions or conversation content.
export async function multimediaPerformanceReport(tx:MediaSQL,user:string,character:number,now=Math.floor(Date.now()/1000)){
 if(!await mediaSchema(tx))return null
 await mediaOwner(tx,user,character)
 const rows=(await tx.execute({sql:"SELECT media,kind,source,count(DISTINCT reference) n FROM commercial_media_events WHERE user_id=? AND character_id=? AND created_at<=? GROUP BY media,kind,source",args:[user,character,now]})).rows
 const results:any={}
 for(const media of ['photo','audio']){
 const count=(kind:string,source?:string)=>rows.filter((r:any)=>r.media===media&&r.kind===kind&&(!source||r.source===source)).reduce((n:number,r:any)=>n+Number(r.n),0)
 const converted=await mediaOne(tx,"SELECT count(DISTINCT a.reference) n FROM commercial_media_events a WHERE a.user_id=? AND a.character_id=? AND a.media=? AND a.kind='acquired' AND a.source='server' AND json_extract(a.payload_json,'$.funding')='gems' AND EXISTS(SELECT 1 FROM commercial_media_events s WHERE s.user_id=a.user_id AND s.character_id=a.character_id AND s.media=a.media AND s.reference=a.reference AND s.kind='presented' AND s.id<a.id AND s.created_at<=a.created_at)",[user,character,media])
 const shown=count('presented'),n=Number(converted.n)
 results[media]={presented:shown,opened:count('opened'),acquired:count('acquired','server'),published:count('published','server'),delivered_client:count('delivered','client'),play_started:count('play_started','client'),play_ended:count('play_ended','client'),rejected:count('rejected'),expired:count('expired','server'),unanswered_observable:count('unanswered','server'),unknown:count('unknown','server'),paid_after_presented:n,paid_conversion:shown?n/shown:null,satisfaction:null}
 }
 const budget=await mediaOne(tx,"SELECT SUM(reserved_microusd) held,SUM(spent_microusd) conservative_spend,SUM(reported_microusd) reported FROM commercial_promotion_budgets WHERE user_id=?",[user])
 return {media:results,promotion:{held_microusd:budget.held??0,conservative_spend_microusd:budget.conservative_spend??0,reported_cost_microusd:budget.reported??null,cost_basis:'reserved_integral_bound_not_invoice'},cash_revenue:null,net_margin:null,cost_per_conversion:null,causal_lift:null}
}
