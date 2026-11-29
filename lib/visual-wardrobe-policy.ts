export const WARDROBE_POLICY=Object.freeze({version:1,stateBytes:1024,descriptorBytes:2048,recentPhotos:8,candidates:100})
// Explicit approved catalog categories; labels select owned products, never invent garments.
export const OUTFIT_OCCASIONS:Readonly<Record<string,readonly string[]>>=Object.freeze({
 outfit_school:['school','library'],outfit_maid_sexy:['home'],outfit_police:['work'],outfit_bunny:['costume'],
 outfit_red_lace:['intimate'],outfit_sheer_white:['intimate'],outfit_corset_red:['intimate'],
 outfit_black_leather:['costume'],outfit_cyber_armor:['fantasy'],outfit_latex_black:['intimate'],
 outfit_nurse:['work'],outfit_male_firefighter:['work'],outfit_male_dancer:['celebration'],
 outfit_male_pirate:['costume'],outfit_male_gladiator:['fantasy'],outfit_male_towel:['bathroom']
})
export function wardrobeOccasion(scene:string){
 if(/gym|workout|exercise/.test(scene))return 'sport'
 if(/restaurant|dinner/.test(scene))return 'dinner'
 if(/office|workplace/.test(scene))return 'work'
 if(/library/.test(scene))return 'library'
 if(/bedroom|home interior|living room/.test(scene))return 'home'
 if(/bathroom/.test(scene))return 'bathroom'
 if(/castle/.test(scene))return 'fantasy'
 return 'normal'
}
