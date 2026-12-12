const fs=require('fs'),path=require('path'),crypto=require('node:crypto'),{loader,root}=require('./narrative-memory-harness.cjs'),{room,compile,env}=require('./photo-rights-harness.cjs');
function fixture(t){
 const h=room(t),n=h.native;
 for(const f of ['014_commercial_events_preferences.sql','015_commercial_opportunities.sql','016_fresh_commercial_pool.sql'])n.exec(fs.readFileSync(path.join(root,'migrations',f),'utf8'));
 n.exec("CREATE TABLE visual_context_states(user_id TEXT,character_id INTEGER,revision INTEGER,state_json TEXT);CREATE TABLE commercial_media_events(id INTEGER PRIMARY KEY);");
 n.exec(fs.readFileSync(path.join(root,'migrations/036_pool_wardrobe.sql'),'utf8'));
 const load=loader(),wardrobe=load('lib/visual-wardrobe.ts'),matching=load('lib/photo-pool-matching.ts'),index=load('lib/photo-pool-index.ts'),schema=load('lib/pool-wardrobe-schema.ts'),namespace='account/private-photos';
 const catalog=compile('lib/photo-catalog.ts',{'@/lib/turso':{db:h.db},'@/lib/photo-contracts':compile('lib/photo-contracts.ts'),'@/lib/photo-r2':{privatePhotoNamespace:()=>namespace},'@/lib/commercial-events':h.commerce});
 const delivery=compile('lib/photo-pool-delivery.ts',{'@/lib/photo-rights':h.rights,'@/lib/commercial-events':h.commerce},{...env,PHOTO_R2_ACCOUNT_ID:'account',PHOTO_R2_BUCKET_NAME:'private-photos'});
 const profile={model:'synthetic-z-turbo',version:1,identity:{model:'synthetic-lora',trigger:'synthetic',weight:1},steps:8,CFGScale:1,width:768,height:1024};
 const descriptor=extra=>matching.poolMatchDescriptor({character:'female_model',profile,compositorVersion:10,identity:['original','same'],level:2,face:2,fields:{scene:'garden',clothing:'opaque casual top and jeans',pose:'standing naturally',camera:'full-length portrait'},hard:['scene'],private:false,...extra});
 async function save(d,id,category='reusable'){
 const ticket=await h.commerce.beginPhotoPoolGeneration(h.db),input={id:ticket.generationId,characterKey:d.character,category,reason:'server_generation_provenance',originalKey:'private-photos/v1/original/'+ticket.generationId+'.webp',previewKey:'private-photos/v1/preview/'+ticket.previewId+'.webp',sha256:crypto.randomBytes(32).toString('hex'),metadata:{provenance:'generated',scene:'garden',outfit:d.outfit,level:d.level,faceLevel:d.face,poolKey:'exact:'+id,poolMatch:d},poolTicket:ticket};
 const [gender,...parts]=d.character.split('_'),archetype=parts.join('_');
 const result=await catalog.registerPrivatePhoto(input);
 h.image(id,result.r2Key,{gender,archetype,characterKey:archetype+'_'+gender,preview:result.blurR2Key});
 n.prepare('UPDATE generated_images SET max_level=?,tag_key=? WHERE id=?').run(d.level,'exact:'+id,id);
 const tx=await h.db.transaction('write');try{await h.rights.resolveCanonicalPhoto(tx,id);await tx.commit()}catch(e){await tx.rollback();throw e}
 await index.projectPoolMatch(h.db,ticket.generationId,d);return {id:ticket.generationId,imageId:id,input}
 }
 const query=d=>({userId:'u',characterKey:d.character,level:d.level,faceLevel:d.face,turbo:true,privateMode:true,outfit:d.outfit,excludePending:true,match:d,tagKey:'unmatched-exact'});
 return {...h,delivery,catalog,n,load,wardrobe,matching,index,schema,namespace,descriptor,save,query};
}
module.exports={fixture};
