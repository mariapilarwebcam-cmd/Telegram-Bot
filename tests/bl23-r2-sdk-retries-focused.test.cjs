'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict')
const {sdkRoom,wav,sha,record,CONFIG}=require('./helpers/bl23-b4-audio-r2-fixture.cjs')
const audioKey='private-audio/v1/operations/1.wav',photoKey='private-photos/v1/original/12345678-1234-4234-8234-123456789abc.webp'
function webp(){const b=wav();b.write('WEBP',8);return b}
function signal(){return AbortSignal.timeout(10000)}
for(const kind of ['audio','photo'])test('real private '+kind+' SDK has exactly one transport attempt on retryable PUT failure',async t=>{
 const h=sdkRoom(kind,{failures:1});t.after(()=>h.close())
 await assert.rejects(kind==='audio'?h.api.putPrivateAudio(audioKey,wav(),signal()):h.api.putPrivatePhoto(photoKey,webp(),signal()))
 assert.equal(h.metrics.applicationSends,1);assert.equal(h.metrics.transportAttempts,1);assert.equal(h.metrics.sdkRetries,0);assert.equal(h.metrics.PUT,1);assert.equal(h.metrics.acceptedPUT,0)
 assert((await h.configuration()).every(c=>c.maxAttempts===1));assert.equal(h.metrics.sends[0].reportedAttempts,1)
 record(t,'B4-private-'+kind,{metrics:h.metrics,configuration:await h.configuration()})
})
test('private audio SDK loss of an accepted PUT acknowledgement is not retried; explicit recovery is GET only',async t=>{
 const h=sdkRoom('audio',{losePutAck:true});t.after(()=>h.close());const bytes=wav()
 await assert.rejects(h.api.putPrivateAudio(audioKey,bytes,signal()))
 assert.equal(h.metrics.transportAttempts,1);assert.equal(h.metrics.acceptedPUT,1);assert.equal(h.metrics.sdkRetries,0)
 const storage=h.load('lib/audio-storage.ts'),manifest={key:audioKey,bytes:44,sha256:sha(bytes),namespace:CONFIG.AUDIO_R2_ACCOUNT_ID+'/'+CONFIG.AUDIO_R2_BUCKET_NAME,mime:'audio/wav'}
 const found=await storage.recoverStoredAudio(manifest,signal());assert(found);assert.equal(h.metrics.PUT,1);assert.equal(h.metrics.GET,1);assert.equal(h.metrics.applicationSends,2);assert.equal(h.metrics.sdkRetries,0);assert.equal(h.metrics.getBytes,44)
 record(t,'B4-private-lost-ack',{metrics:h.metrics,applicationRecoveryCalls:1})
})
test('public legacy SDK retryable failures use its unchanged effective default policy',async t=>{
 const h=sdkRoom('public',{failures:2});t.after(()=>h.close())
 const url=await h.api.uploadToR2('generated/synthetic.webp',webp(),'image/webp',signal());assert.equal(url,'https://media.invalid/generated/synthetic.webp')
 const config=await h.configuration();assert.equal(config.length,1);assert.equal(config[0].maxAttempts,3);assert.equal(h.metrics.applicationSends,1);assert.equal(h.metrics.transportAttempts,3);assert.equal(h.metrics.sdkRetries,2);assert.equal(h.metrics.acceptedPUT,1);assert.equal(h.metrics.sends[0].reportedAttempts,3);assert.equal(h.metrics.applicationPutBytes,44);assert.equal(h.metrics.putWireBytes,132)
 record(t,'B4-public-retry',{metrics:h.metrics,configuration:config,limitation:'Default observed with sanitized environment; no production AWS_MAX_ATTEMPTS or profile settings certified'})
})
test('public legacy SDK can resend accepted bytes after a lost acknowledgement within one application call',async t=>{
 const h=sdkRoom('public',{losePutAck:true});t.after(()=>h.close())
 await h.api.uploadToR2('generated/synthetic.webp',webp(),'image/webp',signal())
 assert.equal(h.metrics.applicationSends,1);assert.equal(h.metrics.transportAttempts,2);assert.equal(h.metrics.sdkRetries,1);assert.equal(h.metrics.acceptedPUT,2);assert.equal(h.objects.size,1);assert.equal(h.metrics.acceptedPayloadBytes,88);assert.equal(h.metrics.applicationPutBytes,44);assert.equal(h.metrics.putWireBytes,88)
 record(t,'B4-public-lost-ack',{metrics:h.metrics,uniqueStoredObjects:h.objects.size,notAnAdditionalGeneration:true})
})
test('public legacy SDK stops at its effective maximum and does not add application retries',async t=>{
 const h=sdkRoom('public',{failures:10});t.after(()=>h.close())
 await assert.rejects(h.api.uploadToR2('generated/synthetic.webp',webp(),'image/webp',signal()))
 assert.equal(h.metrics.applicationSends,1);assert.equal(h.metrics.transportAttempts,3);assert.equal(h.metrics.sdkRetries,2);assert.equal(h.metrics.acceptedPUT,0)
})
for(const kind of ['audio','photo','public'])test(kind+' non-retryable rejection uses one transport attempt',async t=>{
 const h=sdkRoom(kind,{failures:5,status:403});t.after(()=>h.close())
 await assert.rejects(kind==='audio'?h.api.putPrivateAudio(audioKey,wav(),signal()):kind==='photo'?h.api.putPrivatePhoto(photoKey,webp(),signal()):h.api.uploadToR2('generated/synthetic.webp',webp(),'image/webp',signal()))
 assert.equal(h.metrics.transportAttempts,1);assert.equal(h.metrics.applicationSends,1);assert.equal(h.metrics.sdkRetries,0);assert.equal(h.metrics.acceptedPUT,0)
})
test('aborted private/public PUT never reaches the transport',async t=>{
 for(const kind of ['audio','photo','public']){
  const h=sdkRoom(kind);t.after(()=>h.close());const abort=new AbortController();abort.abort()
  await assert.rejects(kind==='audio'?h.api.putPrivateAudio(audioKey,wav(),abort.signal):kind==='photo'?h.api.putPrivatePhoto(photoKey,webp(),abort.signal):h.api.uploadToR2('generated/synthetic.webp',webp(),'image/webp',abort.signal))
  assert.equal(h.metrics.transportAttempts,0);assert.equal(h.metrics.acceptedPUT,0)
 }
})
test('interrupted private GET body is not silently retried by the SDK or application',async t=>{
 const h=sdkRoom('audio',{interruptedGet:true});t.after(()=>h.close());h.objects.set(audioKey,wav())
 await assert.rejects(h.api.getPrivateAudio(audioKey,signal()),/synthetic stream interruption/)
 assert.equal(h.metrics.applicationSends,1);assert.equal(h.metrics.transportAttempts,1);assert.equal(h.metrics.GET,1);assert.equal(h.metrics.PUT,0);assert.equal(h.metrics.sdkRetries,0);assert.equal(h.metrics.getBytes,12)
})

for(const kind of ['audio','photo'])test('private '+kind+' GET retryable failure still uses one SDK attempt',async t=>{
 const h=sdkRoom(kind,{failures:1});t.after(()=>h.close())
 await assert.rejects(kind==='audio'?h.api.getPrivateAudio(audioKey,signal()):h.api.getPrivatePhoto(photoKey,signal()))
 assert.equal(h.metrics.GET,1);assert.equal(h.metrics.applicationSends,1);assert.equal(h.metrics.transportAttempts,1);assert.equal(h.metrics.sdkRetries,0);assert.equal(h.metrics.PUT,0)
 record(t,'B4-private-'+kind+'-GET',{metrics:h.metrics})
})
test('private photo HEAD retryable failure is controlled and is not retried',async t=>{
 const h=sdkRoom('photo',{failures:1});t.after(()=>h.close())
 assert.equal(await h.api.checkPrivatePhotoAvailable(photoKey),'unavailable')
 assert.equal(h.metrics.HEAD,1);assert.equal(h.metrics.transportAttempts,1);assert.equal(h.metrics.sdkRetries,0);assert.equal(h.metrics.PUT,0);assert.equal(h.metrics.GET,0)
 record(t,'B4-private-photo-HEAD',{metrics:h.metrics})
})
