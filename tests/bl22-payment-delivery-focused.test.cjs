'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict'),{fixture,uuid}=require('./helpers/bl22-scenario-fixture.cjs')
const same=(a,b)=>assert.deepEqual(JSON.parse(JSON.stringify(a)),JSON.parse(JSON.stringify(b)))
async function paid(h,type='gems'){const p=await h.stars(type);const r=await p.apply();assert.equal(r.status,200,JSON.stringify(r));assert.equal(h.count('star_purchases'),1);return p}
function scenario(id,fn){test(id,{timeout:60000},async t=>{const h=await fixture(t);await fn(h);h.integrity();t.diagnostic(id+' completed; synthetic shared SQLite, production contracts, no external service')})}
scenario('A01 Stars credit -> chat -> lost response replay',async h=>{
 const p=await paid(h,'hybrid'),before=h.balance(),id=uuid(),r=await h.chat(id);assert.equal(r.operation.status,'published')
 assert.equal(before.purchased_gems,p.plan.credit_gems);assert.equal(h.balance().bonus_gems,p.plan.credit_messages-1)
 const b=h.balance(),again=await h.chat(id);same(again.body,r.body);same(h.balance(),b);assert.equal(h.calls.chat,1);assert.equal(h.count('chat_operations'),1);assert.equal(h.count('conversation_history'),2)
 assert.equal((await p.apply()).status,200);same(h.balance(),b);assert.equal(h.count('star_purchases'),1)
})
scenario('A02 TON USDT credit -> durable Runware image -> replay',async h=>{
 const p=await h.cryptoPayment(),credited=await p.apply();assert.equal(credited.body.status,'paid',JSON.stringify(credited))
 const i=h.imageInput(),r=await h.image(i);assert.equal(r.status,200,JSON.stringify(r));assert.ok(r.body.message_id)
 const b=h.balance(),snapshot=h.one('SELECT snapshot_json FROM multimedia_operation_details').snapshot_json
 assert.equal(b.purchased_gems,p.plan.credit_gems-h.load('lib/levels.ts').getImageCost(1));assert.equal(h.calls.image,1);assert.equal(h.calls.download,1)
 same((await h.image(i)).body,r.body);assert.equal((await p.apply()).body.already,true);same(h.balance(),b);assert.equal(h.calls.image,1)
 assert.equal(h.one('SELECT snapshot_json FROM multimedia_operation_details').snapshot_json,snapshot)
})
for(const method of ['stars','crypto'])scenario('A03 '+method+' VIP credit -> reserved audio quota -> replay',async h=>{
 const p=await h.vip(method),r=await p.apply();assert.ok(['applied','paid'].includes(r.status),JSON.stringify(r));const expiry=h.one('SELECT expires_at FROM subscriptions').expires_at
 await p.apply();assert.equal(h.count('vip_processed_payments'),1);assert.equal(h.one('SELECT expires_at FROM subscriptions').expires_at,expiry)
 const i=h.audioInput(),a=await h.audio(i);assert.equal(a.status,200,JSON.stringify(a));assert.equal(a.body.vip_token_used,true);assert.equal(h.balance().audio_tokens,0)
 const d=h.one('SELECT snapshot_json FROM multimedia_operation_details'),snapshot=d.snapshot_json,b=h.balance();same((await h.audio(i)).body,a.body);same(h.balance(),b)
 assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1);assert.equal(h.one('SELECT snapshot_json FROM multimedia_operation_details').snapshot_json,snapshot)
 assert.match(b.audio_last_refill_at,/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
})
scenario('A04 concurrent same payment -> concurrent same conversion -> one chat',async h=>{
 const p=await h.stars(),rs=await Promise.all([p.apply(),p.apply()]);assert.ok(rs.every(r=>r.status===200),JSON.stringify(rs));assert.equal(h.count('star_purchases'),1);assert.equal(h.balance().purchased_gems,p.plan.credit_gems)
 const core=h.load('lib/gem-exchange-operations.ts'),id=uuid(),results=await Promise.all([core.convertGems(h.db,h.owner,id,2),core.convertGems(h.db,h.owner,id,2)]);same(results[0],results[1]);assert.equal(h.count('gem_exchange_operations'),1)
 const c=uuid(),messages=await Promise.all([h.chat(c),h.chat(c)]);assert.equal(h.calls.chat,1);assert.equal(h.count('chat_operations'),1);assert.equal(h.balance().bonus_gems,2);assert.equal(h.balance().purchased_gems,p.plan.credit_gems-2)
 assert.ok(messages.some(m=>m.operation.status==='published'))
})
scenario('A05 uncertain credit acknowledgement -> same receipt recovery -> consumption',async h=>{
 const p=await h.stars();h.faults.loseCreditAck=true;const lost=await p.apply();assert.equal(h.faults.loseCreditAck,false);assert.equal(lost.status,503);assert.equal(lost.body.reason,'apply_failed');const r=await p.apply();assert.equal(r.status,200,JSON.stringify(r));assert.equal(h.count('star_purchases'),1);assert.equal(h.count('gem_transactions'),1)
 await h.load('lib/gem-exchange-operations.ts').convertGems(h.db,h.owner,uuid(),2);await h.chat();assert.equal(h.calls.chat,1);assert.equal(h.balance().purchased_gems,p.plan.credit_gems-2)
})
scenario('A06 pending invoice / visual callback cannot fund provider work',async h=>{
 const p=await h.stars();assert.equal(h.count('star_purchases'),0);assert.equal(h.balance().purchased_gems,0)
 // Client callbacks are not authority: the production durable status remains pending.
 const status=h.load('lib/stars-credit-status.ts');assert.equal((await status.starsCreditStatus(h.db,h.owner,p.body.invoice_payload)).body.status,'pending');await assert.rejects(h.chat(),/chat_resource_unavailable/)
 assert.notEqual((await h.image(h.imageInput())).status,200);assert.equal(h.calls.image,0);assert.equal(h.calls.chat??0,0);assert.equal(h.count('gem_transactions'),0)
 assert.equal((await p.apply()).status,200);assert.equal(h.count('star_purchases'),1);assert.equal((await status.starsCreditStatus(h.db,h.owner,p.body.invoice_payload)).body.status,'paid')
})
scenario('A07 purchase -> roulette two audio tokens -> one consumed -> replay',async h=>{
 await paid(h);const purchased=h.balance().purchased_gems;h.rng.push(0.1,0.5,0.9);const id=uuid(),spin=await h.spin(id);assert.equal(spin.status,200,JSON.stringify(spin));assert.equal(spin.body.reward_type,'audio_token');assert.equal(spin.body.reward_quantity,2)
 assert.equal(h.balance().purchased_gems,purchased-50);assert.equal(h.one('SELECT cost_gems FROM gacha_history').cost_gems,50);assert.equal(h.count('gem_transactions',"amount=-50"),1)
 const b=h.balance();assert.equal(h.count('user_inventory',"item_type='audio_token'"),2);same((await h.spin(id)).body,spin.body);same(h.balance(),b)
 const i=h.audioInput(),a=await h.audio(i);assert.equal(a.status,200,JSON.stringify(a));assert.equal(a.body.free_token_used,true);await h.audio(i)
 assert.equal(h.count('user_inventory',"item_type='audio_token'"),1);assert.equal(h.calls.phrase,1);assert.equal(h.calls.tts,1);assert.equal(h.count('gacha_history'),1)
})
scenario('A08 purchase -> roulette outfit -> permanent gift -> private thank-you photo',async h=>{
 await paid(h);const purchased=h.balance().purchased_gems;h.rng.push(0.03,0.9,0.9);const spin=await h.spin();assert.equal(spin.status,200,JSON.stringify(spin));assert.equal(spin.body.reward_type,'outfit');assert.equal(h.count('user_inventory',"item_type='outfit'"),1)
 assert.equal(h.balance().purchased_gems,purchased-50);assert.equal(h.one('SELECT cost_gems FROM gacha_history').cost_gems,50);assert.equal(h.count('gacha_history'),1);assert.equal(h.count('gem_transactions',"amount=-50"),1)
 const key=uuid(),e=await h.assign(key);assert.ok(e.event?.id,JSON.stringify(e));const r=await h.gift(e.event.id);assert.equal(r.kind,'ready',JSON.stringify(r));const b=h.balance()
 assert.equal((await h.assign(key)).event.id,e.event.id);assert.equal((await h.gift(e.event.id)).kind,'ready');same(h.balance(),b)
 assert.equal(h.count('gift_events'),1);assert.equal(h.count('user_inventory',"item_type='outfit'"),0);assert.equal(h.calls.image,1);assert.equal(h.calls.download,1)
 const character=h.one('SELECT owned_outfits FROM user_characters WHERE id=1');assert.ok(JSON.parse(character.owned_outfits).includes('outfit_maid_sexy'));assert.ok(h.count('photo_access_grants')>0)
 await assert.rejects(h.load('lib/gift-photo-adapter.ts').createDurableGiftPhotoWorker(h.db).process({userId:h.other,characterId:1,eventId:e.event.id}),/event_not_found/);assert.equal(h.calls.image,1);assert.equal(h.balance().purchased_gems,purchased-50)
})
scenario('A09 purchase -> blocked offer unlock -> expiry preserves acquired rights',async h=>{
 await paid(h);const i=h.imageInput(uuid(),{body:{photo_protocol:1,is_direct_request:false}}),r=await h.image(i);assert.equal(r.status,200,JSON.stringify(r));assert.equal(r.body.is_locked,true);assert.equal(r.body.image_url,undefined)
 const offer=Number(r.body.offer_id),row=h.one('SELECT * FROM photo_offers WHERE id=?',[offer]),before=h.balance(),engine=h.load('lib/unlock-engine.ts')
 const acquired=await engine.unlockOffer(h.owner,offer);assert.ok(acquired);assert.equal(h.balance().purchased_gems,before.purchased_gems-row.price_gems)
 const b=h.balance(),proof=h.count('commercial_events',"kind='acquisition_confirmed'");assert.ok(proof>0)
 h.native.prepare('UPDATE photo_offers SET created_at=unixepoch()-999999 WHERE id=?').run(offer)
 assert.equal((await engine.unlockOffer(h.owner,offer)).already_unlocked,true);same(h.balance(),b);assert.equal(h.count('commercial_events',"kind='acquisition_confirmed'"),proof)
 const photo=await h.load('lib/photo-rights.ts').resolveCanonicalPhoto(h.db,Number(row.image_id));assert.equal(await h.load('lib/photo-rights.ts').hasPhotoRight(h.db,h.owner,photo),true);assert.equal(await h.load('lib/photo-rights.ts').hasPhotoRight(h.db,h.other,photo),false)
})
scenario('A10 purchase -> exact exchange -> messages, response loss and original intent',async h=>{
 const p=await paid(h),core=h.load('lib/gem-exchange-operations.ts'),id=uuid(),r=await core.convertGems(h.db,h.owner,id,2)
 same((await core.recoverGemExchange(h.db,h.owner,id)).result,r);same(await core.convertGems(h.db,h.owner,id,2),r)
 assert.equal(h.balance().bonus_gems,3);assert.equal(h.balance().purchased_gems,p.plan.credit_gems-2);await h.chat();assert.equal(h.balance().bonus_gems,2);assert.equal(h.count('gem_exchange_operations'),1)
})
scenario('A11 reused operation identity with different intent rejects without movement',async h=>{
 await paid(h);const core=h.load('lib/gem-exchange-operations.ts'),id=uuid();await core.convertGems(h.db,h.owner,id,2);const before=h.balance(),ledgers=h.count('gem_transactions')
 await assert.rejects(core.convertGems(h.db,h.owner,id,4),/exchange_intent_conflict/);same(h.balance(),before);assert.equal(h.count('gem_transactions'),ledgers);assert.equal(h.calls.image,0);assert.equal(h.calls.tts,0)
 const chat=h.load('lib/chat-operations.ts'),chatId=uuid(),input={owner:h.owner,characterId:1,requestId:chatId,message:'Synthetic first intent',penalty:0,isVip:false,vipLimit:200,hookGrant:5};await chat.reserveChat(h.db,input);const reserved=h.balance()
 await assert.rejects(chat.reserveChat(h.db,{...input,message:'Different intent'}),/chat_intent_conflict/);same(h.balance(),reserved)
 const spinId=uuid();await h.spin(spinId);const spun=h.balance(),rng=h.calls.rng;assert.equal((await h.spin(spinId,h.owner,{protocol:1,kind:'standard',interested_in:'male'})).status,409);same(h.balance(),spun);assert.equal(h.calls.rng,rng)
 const image=h.imageInput(),published=await h.image(image);assert.equal(published.status,200,JSON.stringify(published));const charged=h.balance(),generated=h.calls.image;assert.equal((await h.image({...image,fingerprint:'different-intent'})).status,409);same(h.balance(),charged);assert.equal(h.calls.image,generated)
})
scenario('A12 another owner cannot recover or acquire private chain results',async h=>{
 await paid(h);const i=h.imageInput(),r=await h.image(i);assert.equal(r.status,200,JSON.stringify(r));const row=h.one('SELECT image_id FROM inventory_operation_results WHERE operation_key=?',[i.requestId]),photo=await h.load('lib/photo-rights.ts').resolveCanonicalPhoto(h.db,Number(row.image_id))
 assert.equal(await h.load('lib/photo-rights.ts').hasPhotoRight(h.db,h.owner,photo),true);assert.equal(await h.load('lib/photo-rights.ts').hasPhotoRight(h.db,h.other,photo),false)
 const b=h.balance(h.other),calls=h.calls.image,ledgers=h.count('gem_transactions');assert.notEqual((await h.image({...i,owner:h.other})).status,200)
 same(h.balance(h.other),b);assert.equal(h.calls.image,calls);assert.equal(h.count('gem_transactions'),ledgers)
 const audio=h.audioInput(),played=await h.audio(audio);assert.equal(played.status,200,JSON.stringify(played));const op=h.one("SELECT id FROM inventory_operation_results WHERE operation_kind='audio' AND operation_key=?",[audio.requestId]),access=h.load('lib/audio-access.ts');assert.ok(await access.ownedAudioArtifact({telegramId:h.owner,operationId:Number(op.id)}));assert.equal(await access.ownedAudioArtifact({telegramId:h.other,operationId:Number(op.id)}),null)
 const id=uuid(),core=h.load('lib/gem-exchange-operations.ts');await core.convertGems(h.db,h.owner,id,2);assert.equal(await core.recoverGemExchange(h.db,h.other,id),null)
})
