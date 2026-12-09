const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {loader,root}=require('./narrative-memory-harness.cjs'),load=loader()
const catalog=load('lib/character-visual-identity.ts'),registry=load('lib/character-image-profiles.ts')
function assertVisualIdentity(c,key){
 const identity=catalog.characterVisualIdentity(key),signature=JSON.parse(c.presentationSignature),profile=registry.CHARACTER_IMAGE_PROFILES[key]
 assert.equal(c.prompt.split(profile.identity.trigger).length-1,1)
 assert.equal(signature.identitySHA256,identity.referenceSHA256);assert.equal(signature.identityRevision,identity.version);assert.equal(signature.identityVersion,catalog.VISUAL_IDENTITY_VERSION)
 for(const descriptor of identity.descriptors)assert(c.prompt.includes(descriptor),key+': '+descriptor)
 assert.match(c.prompt,/When the face is in frame, show natural, well-defined facial features/)
 assert.doesNotMatch(c.prompt,/face completely hidden|face only partially visible|no visible facial features|directly behind the subject/)
 assert(c.prompt.includes(identity.style));assert(c.prompt.length<=3000)
 return {identity,signature,residual:identity.descriptors.reduce((text,descriptor)=>text.replaceAll(descriptor,''),c.prompt)}
}
function seedSemantic(h,fields,text,owner='u',character=1){
 const native=h.native??h.database
 if(!native.prepare("SELECT 1 FROM sqlite_schema WHERE name='visual_context_states'").get())native.exec(fs.readFileSync(path.join(root,'migrations/031_visual_context.sql'),'utf8'))
 const id=Number(native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES(?,?,'assistant',?)").run(owner,character,text).lastInsertRowid)
 const document={v:1,fields:Object.fromEntries(Object.entries(fields).map(([slot,value])=>[slot,{value,sources:[id]}])),evidence:{[id]:crypto.createHash('sha256').update(text).digest('hex')}}
 native.prepare("INSERT INTO visual_context_states(user_id,character_id,memory_stamp,state_json,through_id)VALUES(?,?,'none',?,?)").run(owner,character,JSON.stringify(document),id)
 return id
}
module.exports={assertVisualIdentity,seedSemantic}
