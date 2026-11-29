import {multimediaPerformanceReport} from './commercial-media-analytics'
import { opportunitySchema } from '@/lib/commercial-opportunities'
import type { PhotoSQL } from '@/lib/photo-rights'
import { commercialEpoch,commercialMetrics,commercialEvidenceSQL } from '@/lib/commercial-events'
/** Internal reporting only: no HTTP route, providers, prices, rights or financial writes. */
export async function commercialPerformanceReport(tx:PhotoSQL,scope:{userId:string;characterId:number},now=Math.floor(Date.now()/1000)){
 const epoch=await commercialEpoch(tx);if(!epoch)return null
 const base:Record<string,unknown>|null=await commercialMetrics(tx,scope,now)
 const evidence=commercialEvidenceSQL(epoch,scope,now)
 const rows=await tx.execute({sql:`${evidence.sql} SELECT COUNT(DISTINCT s.offer_id) AS exposures,
 COUNT(DISTINCT CASE WHEN EXISTS(SELECT 1 FROM evidence a WHERE a.kind='acquisition_confirmed' AND a.payment_mode='gems' AND a.user_id=s.user_id AND a.character_id=s.character_id AND a.offer_id=s.offer_id AND a.id>s.id AND a.created_at>=s.created_at AND a.created_at<=s.created_at+86400) THEN s.offer_id END) AS paid_after,
 COUNT(DISTINCT CASE WHEN EXISTS(SELECT 1 FROM evidence a WHERE a.kind='explicit_rejection' AND a.user_id=s.user_id AND a.character_id=s.character_id AND a.offer_id=s.offer_id AND a.id>s.id AND a.created_at>=s.created_at AND a.created_at<=s.created_at+86400) THEN s.offer_id END) AS rejected_after
 FROM evidence s WHERE s.user_id=? AND s.character_id=? AND s.kind='reminder_shown' AND s.image_id>? AND s.offer_id>? AND s.message_id>? AND s.created_at+86400<=?`,args:[...evidence.args,scope.userId,scope.characterId,epoch.image_floor,epoch.offer_floor,epoch.message_floor,now]})
 const quality=await tx.execute({sql:`${evidence.sql} SELECT (SELECT COUNT(*) FROM commercial_events WHERE user_id=? AND character_id=?)-(SELECT COUNT(*) FROM evidence) AS excluded`,args:[...evidence.args,scope.userId,scope.characterId]})
 const association=rows.rows[0],exposures=Number(association.exposures),generated=Number(base?.new_generations??0),unknown=Number(base?.generations_without_estimate??0)
 let multimedia=null;try{multimedia=await multimediaPerformanceReport(tx,scope.userId,scope.characterId,now)}catch{/* Incomplete optional schema does not falsify historical reporting. */}
 return {...base,multimedia,data_quality:{source:'verified_events',excluded_events:Number(quality.rows[0].excluded)},reminders:{matured_exposures:exposures,paid_after:Number(association.paid_after),rejected_after:Number(association.rejected_after),paid_rate:exposures?Number(association.paid_after)/exposures:null,rejection_rate:exposures?Number(association.rejected_after)/exposures:null,window_seconds:86400,incremental_lift:null,interpretation:'temporal_association_only'},
  costs:{known_generation_microusd:base?.estimated_generation_cost_microusd??null,estimate_coverage:generated?(generated-unknown)/generated:null,reuse_delivery_cost:null,cash_revenue:null,profit:null}}
}
/** Aggregate opt-in experiments; never used to change policies or auto-promote a variant. */
export async function commercialExperimentReport(tx:PhotoSQL,id:'copy-v1'|'reminder-holdout-v1',now=Math.floor(Date.now()/1000)){
 const epoch=await commercialEpoch(tx);if(!epoch)return null
 if(!await opportunitySchema(tx))return null
 const evidence=commercialEvidenceSQL(epoch,undefined,now)
 const units=id==='reminder-holdout-v1'?`SELECT e.id,e.user_id,e.character_id,e.offer_id,e.created_at,json_extract(e.payload_json,'$.experiment.variant') AS variant FROM evidence e JOIN user_characters c ON c.id=e.character_id AND c.telegram_id=e.user_id
 WHERE e.kind='opportunity_detected' AND json_extract(e.payload_json,'$.purpose')='reminder_eligibility' AND json_extract(e.payload_json,'$.experiment.id')='reminder-holdout-v1' AND json_extract(e.payload_json,'$.experiment.version')=1 AND e.image_id>${Number(epoch.image_floor)} AND e.offer_id>${Number(epoch.offer_floor)} AND e.message_id>${Number(epoch.message_floor)}`
 :`SELECT s.id,o.user_id,o.character_id,json_extract(o.result_json,'$.offer_id') AS offer_id,s.created_at,json_extract(o.context_json,'$.decision.experiment.variant') AS variant FROM commercial_opportunities o JOIN user_characters c ON c.id=o.character_id AND c.telegram_id=o.user_id JOIN evidence s ON s.user_id=o.user_id AND s.character_id=o.character_id AND s.message_id=o.message_id AND s.kind='opportunity_shown'
 WHERE json_extract(o.context_json,'$.decision.experiment.id')='copy-v1' AND json_extract(o.context_json,'$.decision.experiment.version')=1 AND o.message_id>${Number(epoch.message_floor)}`
 const rows=await tx.execute({sql:`${evidence.sql}, units AS (${units}) SELECT variant,COUNT(*) AS enrolled,
 COUNT(DISTINCT CASE WHEN created_at+86400<=? THEN user_id END) AS independent_users,
 SUM(CASE WHEN created_at+86400<=? THEN 1 ELSE 0 END) AS matured,
 SUM(CASE WHEN created_at+86400<=? AND EXISTS(SELECT 1 FROM evidence a WHERE a.user_id=units.user_id AND a.character_id=units.character_id AND a.offer_id=units.offer_id AND a.kind='acquisition_confirmed' AND a.payment_mode='gems' AND a.id>units.id AND a.created_at>=units.created_at AND a.created_at<=units.created_at+86400 AND NOT EXISTS(SELECT 1 FROM units later WHERE later.user_id=units.user_id AND later.character_id=units.character_id AND later.offer_id=units.offer_id AND later.id>units.id AND later.id<a.id AND later.created_at<=a.created_at AND later.created_at>=a.created_at-86400)) THEN 1 ELSE 0 END) AS paid,
 SUM(CASE WHEN created_at+86400<=? AND EXISTS(SELECT 1 FROM evidence a WHERE a.user_id=units.user_id AND a.character_id=units.character_id AND a.offer_id=units.offer_id AND a.kind='explicit_rejection' AND a.id>units.id AND a.created_at>=units.created_at AND a.created_at<=units.created_at+86400 AND NOT EXISTS(SELECT 1 FROM units later WHERE later.user_id=units.user_id AND later.character_id=units.character_id AND later.offer_id=units.offer_id AND later.id>units.id AND later.id<a.id AND later.created_at<=a.created_at AND later.created_at>=a.created_at-86400)) THEN 1 ELSE 0 END) AS rejected
 FROM units WHERE variant IN('control','treatment') AND created_at<=? GROUP BY variant`,args:[...evidence.args,now,now,now,now,now]})
 const groups={control:{enrolled:0,matured:0,independent_users:0,paid:0,rejected:0,rate:null as number|null},treatment:{enrolled:0,matured:0,independent_users:0,paid:0,rejected:0,rate:null as number|null}}
 for(const row of rows.rows){const group=groups[String(row.variant) as 'control'|'treatment'];group.enrolled=Number(row.enrolled);group.independent_users=Number(row.independent_users);group.matured=Number(row.matured);group.paid=Number(row.paid);group.rejected=Number(row.rejected);group.rate=group.matured?group.paid/group.matured:null}
 const overlap=await tx.execute({sql:`${evidence.sql}, units AS (${units}) SELECT COUNT(*) AS n FROM (SELECT user_id FROM units WHERE variant IN('control','treatment') AND created_at+86400<=? GROUP BY user_id HAVING COUNT(DISTINCT variant)>1)`,args:[...evidence.args,now]})
 const crossArmUsers=Number(overlap.rows[0].n)
 const enough=groups.control.independent_users>=20&&groups.treatment.independent_users>=20&&crossArmUsers===0
 return {id,version:1,groups,cross_arm_users:crossArmUsers,window_seconds:86400,incremental_lift:id==='reminder-holdout-v1'&&enough?groups.treatment.rate!-groups.control.rate!:null,
  interpretation:id==='reminder-holdout-v1'?'randomized_eligibility_intention_to_treat':'confirmed_exposure_association',requires_statistical_review:true,auto_activation:false,cash_revenue:null,profit:null}
}
