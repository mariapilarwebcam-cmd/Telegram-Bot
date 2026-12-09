'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{fixture}=require('./helpers/image-operation-adapter-fixture.cjs')
test('F accepted generation preserves economic5 and visible face with visual1; replay is fixed',async t=>{
 const h=fixture(t,{identityLora:true,f:true});h.native.exec(fs.readFileSync('migrations/030_commercial_context.sql','utf8'))
 for(let n=0;n<90;n++)h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('u',1,'user','synthetic')").run()
 h.native.exec("INSERT INTO image_generations(telegram_id,character_id,tag_key,model,level)VALUES('u',1,'before','before',5)")
 const c={...h.native.prepare('SELECT * FROM user_characters WHERE id=1').get()},messageId=Number(h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('u',1,'assistant','reply')").run().lastInsertRowid)
 const prepared=await h.opportunities.prepareCommercialOpportunity(h.db,{userId:'u',character:c,level:5,presentationLevel:1,faceLevel:5,f:true,signal:{v:1,fit:'yes',scene:'garden',source:{turn:0,start:0,end:6}},messageId,sequence:90,text:'quiero una foto en jardin',contextText:'jardin',eligible:true,lang:'es',privateReady:true})
 assert.equal(prepared.opportunity?.mode,'generate',JSON.stringify(prepared));assert.equal(h.calls.generate,0)
 const i=h.input({body:{photo_protocol:1,is_direct_request:false,commercial_opportunity_id:prepared.opportunity.id}}),r=await h.api.dispatchProtectedImage(i)
 assert.equal(r.status,200,JSON.stringify({r,...h.diagnostic()}));const terms=JSON.parse(h.native.prepare('SELECT snapshot_json FROM multimedia_operation_details').get().snapshot_json).terms
 assert.equal(terms.economicSelection.level,5);assert.equal(terms.plan.level,5);assert.equal(terms.plan.renderLevel,1);assert.equal(terms.plan.faceLevel,5);assert.equal(terms.plan.providerRequest.level,1);assert.match(terms.plan.prompt,/natural, well-defined facial features/);assert.doesNotMatch(terms.plan.prompt,/lingerie/)
 assert.equal(h.calls.usedInput.level,1);assert.equal(r.body.level,5);assert.equal(r.body.cost,0);assert.equal(r.body.is_locked,true);assert.equal(h.calls.generate,1)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,100)
 const replay=await h.api.dispatchProtectedImage(i);assert.equal(replay.body.message_id,r.body.message_id);assert.equal(h.calls.generate,1)
 const metadata=JSON.parse(h.native.prepare('SELECT metadata_json FROM photo_assets ORDER BY rowid DESC LIMIT 1').get().metadata_json);assert.equal(metadata.level,1);assert.equal(metadata.faceLevel,5)
})
