const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs')
const {room}=require('./helpers/photo-rights-harness.cjs'),{moduleFor}=require('./helpers/commercial-opportunities-harness.cjs')
async function setup(t){
 const h=room(t);for(const f of ['014_commercial_events_preferences.sql','015_commercial_opportunities.sql'])h.native.exec(fs.readFileSync('migrations/'+f,'utf8'))
 h.op=moduleFor(h);h.character={...h.native.prepare('SELECT * FROM user_characters WHERE id=1').get()}
 const message=Number(h.native.prepare("INSERT INTO conversation_history(telegram_id,character_id,role,content) VALUES('u',1,'assistant','test')").run().lastInsertRowid)
 const prepared=await h.op.prepareCommercialOpportunity(h.db,{userId:'u',character:h.character,level:1,messageId:message,sequence:20,text:'quiero una foto en el jardin',contextText:'jardin',eligible:true,lang:'es',privateReady:true})
 assert.equal(prepared.opportunity.mode,'generate');h.id=prepared.opportunity.id;return h
}
test('opportunity claim and caller economic reservation roll back together',async t=>{
 const h=await setup(t),tx=await h.db.transaction('write')
 await h.op.claimGenerationOpportunityTx(tx,'u',h.character,1,h.id,'request-original')
 await tx.execute("UPDATE users SET purchased_gems=purchased_gems-1 WHERE telegram_id='u'")
 await tx.rollback()
 const row=h.native.prepare('SELECT status,request_id FROM commercial_opportunities WHERE id=?').get(h.id)
 assert.equal(row.status,'ready');assert.equal(row.request_id,null);assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,100)
})
test('caller commits one atomic claim; repeated request remains pending rather than reopening generation',async t=>{
 const h=await setup(t),tx=await h.db.transaction('write')
 await h.op.claimGenerationOpportunityTx(tx,'u',h.character,1,h.id,'request-original')
 await tx.execute("UPDATE users SET purchased_gems=purchased_gems-1 WHERE telegram_id='u'");await tx.commit()
 const row=h.native.prepare('SELECT status,request_id FROM commercial_opportunities WHERE id=?').get(h.id)
 assert.equal(row.status,'started');assert.equal(row.request_id,'request-original')
 await assert.rejects(h.op.claimGenerationOpportunity(h.db,'u',h.character,1,h.id,'request-original'),/pending/)
 await assert.rejects(h.op.claimGenerationOpportunity(h.db,'u',h.character,1,h.id,'request-different'),/pending/)
 assert.equal(h.native.prepare("SELECT purchased_gems FROM users WHERE telegram_id='u'").get().purchased_gems,99)
})
test('transaction-scoped claim preserves disabled-gate and owner guards without lifecycle calls',async t=>{
 const h=await setup(t),off=moduleFor({...h,commerce:{...h.commerce,commercialPhotosEnabled:()=>false}},{env:{COMMERCIAL_PHOTOS_ENABLED:'false'}})
 let writes=0;await assert.rejects(off.claimGenerationOpportunityTx({execute:async()=>{writes++;throw Error('must not access SQL')}},'u',h.character,1,h.id,'r'),/services_unavailable/);assert.equal(writes,0)
 const tx=await h.db.transaction('write');try{await assert.rejects(h.op.claimGenerationOpportunityTx(tx,'other',h.character,1,h.id,'r'),/context_not_found/)}finally{await tx.rollback()}
 assert.equal(h.native.prepare('SELECT status FROM commercial_opportunities WHERE id=?').get(h.id).status,'ready')
})
