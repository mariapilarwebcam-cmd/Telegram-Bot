// Shared persisted-state predicate. Flags alone never establish completed onboarding.
export type OnboardingNext='age'|'gender'|'interest'|'preferences'|'done'
export type OnboardingProfile={age_verified?:unknown;gender?:unknown;interested_in?:unknown;onboarding_complete?:unknown}
export const onboardingFlag=(value:unknown):boolean=>value===true||value===1||value==='1'
export const validOnboardingGender=(value:unknown):value is 'male'|'female'=>value==='male'||value==='female'
export const validOnboardingInterest=(value:unknown):value is 'male'|'female'|'both'=>validOnboardingGender(value)||value==='both'
export function onboardingState(user:OnboardingProfile|null|undefined):{complete:boolean;next:OnboardingNext}{
 if(!user||!onboardingFlag(user.age_verified))return {complete:false,next:'age'}
 if(!validOnboardingGender(user.gender))return {complete:false,next:'gender'}
 if(!validOnboardingInterest(user.interested_in))return {complete:false,next:'interest'}
 if(!onboardingFlag(user.onboarding_complete))return {complete:false,next:'preferences'}
 return {complete:true,next:'done'}
}
