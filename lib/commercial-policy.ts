import type {EconomicProfile} from './chat-resource-policy'
export const COMMERCIAL_POLICY=Object.freeze({
 version:2,day:86400,week:604800,opportunitySeconds:86400,followupDays:7,followupTurns:2,
 followupSeconds:172800,rejectionSeconds:86400,learningDays:90,explicitDays:180,inactivityDays:30,
 minContents:3,minOccasions:2,globalDaily:2,globalWeekly:6,unproductiveFirst:3,unproductiveNext:2,
 pauseSeconds:30*86400,stateBytes:4096,maxPreferences:32,contextBytes:2048,eventBytes:512,
 retentionDays:180,promoMaxMicrousd:2000,promoDailyMicrousd:20000,promoMonthlyMicrousd:200000,
 promoReviewSamples:10,promoPauseSeconds:7*86400
})
export const COMMERCIAL_PROFILES=Object.freeze({
 new_free:{turns:6,seconds:3600,daily:2,weekly:4},
 recurring_free:{turns:12,seconds:86400,daily:1,weekly:2},
 occasional:{turns:8,seconds:21600,daily:1,weekly:4},
 habitual:{turns:6,seconds:21600,daily:2,weekly:6},
 vip:{turns:8,seconds:43200,daily:1,weekly:4}
})
export type MediaKind='photo'|'audio'
export function commercialWindow(profile:EconomicProfile,x:{daily:number;weekly:number;globalDaily:number;globalWeekly:number;lastAt:number;lastSequence:number;sequence:number;now:number;unproductive:number;pausedUntil:number},explicit=false){
 if(explicit)return true
 const p=COMMERCIAL_PROFILES[profile],c=COMMERCIAL_POLICY
 if(!p||x.pausedUntil>x.now||x.globalDaily>=c.globalDaily||x.globalWeekly>=c.globalWeekly||x.daily>=p.daily||x.weekly>=p.weekly||x.sequence-x.lastSequence<p.turns||x.now-x.lastAt<p.seconds)return false
 return !(profile==='recurring_free'&&x.unproductive>=c.unproductiveFirst&&(x.weekly>=1||x.now-x.lastAt<c.week))
}
export const commercialTag=(s:unknown):s is string=>typeof s==='string'&&/^(medium:(photo|audio)|scene:(garden|bedroom|bathroom|sunset_beach|kitchen_intimacy|post_workout))$/.test(s)
