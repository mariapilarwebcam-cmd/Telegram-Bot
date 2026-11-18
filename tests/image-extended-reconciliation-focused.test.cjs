const {test}=require('node:test'),assert=require('node:assert/strict')
const {compile}=require('./helpers/photo-rights-harness.cjs')
const REQUEST_ID='b1234567-1234-4234-8234-123456789abc'
for(const opportunity of [false,true]){
 const label=opportunity?'commercial opportunity':'image operation'
 function load(options={}){
  const calls=[]
  const mod=compile(opportunity?'app/api/photos/opportunities/reconcile/route.ts':'app/api/image-operations/reconcile/route.ts',{
   'next/server':{NextResponse:{json:(b,i)=>Response.json(b,i)}},
   '@/lib/telegram-auth':{authenticateTelegramRequest:async()=>options.unauthorized?{ok:false,error:'unauthorized',status:401}:{ok:true,telegramId:'owner'}},
   '@/lib/inventory-operations-http':{
    ...(options.oldFixture?{}:{hasExtendedImageOperation:async i=>{calls.push(['recognize',i]);if(options.recognitionError)throw Error('SQL failed');return options.extended!==false}}),
    reconcileTokenImageOperation:async i=>{calls.push(['old',i]);return {status:409,body:{error:'old_pending'}}}},
   '@/lib/image-operation-adapter':{reconcileProtectedImage:async i=>{calls.push(['protected',i]);if(options.failure)throw Error('recovery failed');return options.nullResult?null:{status:200,body:{replay:true,message_id:42}}}},
   '@/lib/turso':{db:{}},'@/lib/commercial-opportunities':{readOpportunity:async(db,owner,character,id)=>{calls.push(['opportunity',{owner,character,id}]);return {mode:options.pool?'pool':'generate',status:'started',request_id:REQUEST_ID}}}
  },{COMMERCIAL_PHOTOS_ENABLED:'false',MULTIMEDIA_LEGACY_OPERATIONS_ENABLED:'false'})
  return {calls,post:()=>mod.POST(new Request('https://local.invalid',{method:'POST',body:JSON.stringify({character_id:7,request_id:REQUEST_ID,commercial_opportunity_id:'opportunity',telegram_id:'forged'})}))}
 }
 test(label+' extended reconciliation remains available with gates OFF and signed ownership',async()=>{const h=load(),r=await h.post();assert.equal(r.status,200);assert.deepEqual(await r.json(),{replay:true,message_id:42});assert.equal(h.calls.filter(c=>c[0]==='old').length,0);const input=h.calls.find(c=>c[0]==='protected')[1];assert.equal(input.owner,'owner');assert.equal(input.characterId,7);assert.equal(input.requestId,REQUEST_ID);assert(input.signal instanceof AbortSignal)})
 test(label+' extended failure never falls back to old economic recovery',async()=>{for(const option of [{failure:true},{nullResult:true},{recognitionError:true}]){const h=load(option),r=await h.post();assert(r.status>=500);assert.equal(h.calls.filter(c=>c[0]==='old').length,0)}})
 test(label+' ordinary S32 reconciliation retains existing helper',async()=>{for(const option of [{extended:false},{oldFixture:true}]){const h=load(option),r=await h.post();assert.equal(r.status,409);assert.equal(h.calls.filter(c=>c[0]==='old').length,1);assert.equal(h.calls.filter(c=>c[0]==='protected').length,0)}})
 test(label+' rejects unauthenticated before all reads or recovery',async()=>{const h=load({unauthorized:true});assert.equal((await h.post()).status,401);assert.deepEqual(h.calls,[])})
 if(opportunity)test('pool deliveries also reconcile through the durable protected operation',async()=>{const h=load({pool:true});assert.equal((await h.post()).status,200);assert.equal(h.calls.filter(c=>c[0]==='protected').length,1);assert.equal(h.calls.filter(c=>c[0]==='old').length,0)})
}
