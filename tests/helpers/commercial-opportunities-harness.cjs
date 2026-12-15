const {compile,env}=require('./photo-rights-harness.cjs')
function moduleFor(h,settings={}){
 const outfits=compile('lib/runware-turbo-outfits.ts',{'@/lib/outfits':compile('lib/outfits.ts'),'@/lib/content-policy':require('./content-policy.cjs')}),compositor=compile('lib/runware-turbo-compositor.ts',{'@/lib/runware-turbo-outfits':outfits,'@/lib/content-policy':require('./content-policy.cjs')})
 const profile={model:'test',version:settings.version??1,identity:{model:'lora',trigger:'adult_model_uniq',weight:1},width:512,height:768,steps:4,CFGScale:1}
 const context=compile('lib/commercial-context.ts',{'./content-policy':require('./content-policy.cjs')})
 return compile('lib/commercial-opportunities.ts',{'./conversation-style':{NATURAL_CONVERSATION_ENABLED:true},'./commercial-context':{...context,COMMERCIAL_INTELLIGENCE_ENABLED:!!settings.f,commercialAcceptanceReady:async()=>true,revalidateCommercialTerms:(...args)=>context.revalidateCommercialTerms(...args,!!settings.f)},'./commercial-copy':compile('lib/commercial-copy.ts',{'./character-personalities':require('./character-personalities.cjs')}),'@/lib/commercial-events':h.commerce,'@/lib/commercial-learning':compile('lib/commercial-learning.ts',{'node:crypto':require('node:crypto'),'@/lib/commercial-events':h.commerce},{...env,...settings.env}),'@/lib/photo-pool-delivery':h.delivery,'@/lib/image-generation-profile':{resolveImageGenerationProfile:()=>settings.turbo?{mode:'identity_lora',characterKey:'female_model',profile}:{mode:'legacy'},isCharacterImageDeliveryEnabled:()=>true},'@/lib/runware-turbo-compositor':compositor,'@/lib/runware-turbo-pool':compile('lib/runware-turbo-pool.ts',{'node:crypto':require('node:crypto')})},{...env,...settings.env})
}

module.exports={moduleFor}
