'use strict'
// No DNS, TLS, provider or storage network activity: native transports are replaced at module loading.
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),{EventEmitter}=require('node:events'),ts=require('typescript')
const root=path.resolve(__dirname,'..'),source=fs.readFileSync(path.join(root,'lib/image-download.ts'),'utf8'),compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText
const HOST='im.runware.ai',URL_OK='https://'+HOST+'/image/synthetic.webp?signature=PRIVATE_TEST_SECRET',MAX=16*1024*1024
const WEBP=Buffer.from('RIFF0000WEBPsynthetic-only'),PNG=Buffer.from([137,80,78,71,13,10,26,10,0]),JPEG=Buffer.from([255,216,255,217])
const tick=()=>new Promise(setImmediate)
function fixture(options={}){
 const calls={dns:[],cancel:0,requests:[],agentOptions:[],agentDestroyed:0,requestDestroyed:0,responseDestroyed:0,sharp:[],decoderDestroyed:0,timers:[],cleared:0,chunks:0,tlsNames:[]},timers=new Map();let timerId=0
 class Resolver{
  resolve4(host){calls.dns.push([4,host]);if(options.dnsHang)return new Promise(()=>{});if(options.error4)return Promise.reject(Object.assign(Error('PRIVATE_TEST_SECRET'),{code:options.error4}));return Promise.resolve(options.v4??['8.8.8.8'])}
  resolve6(host){calls.dns.push([6,host]);if(options.dnsHang)return new Promise(()=>{});if(options.error6)return Promise.reject(Object.assign(Error('PRIVATE_TEST_SECRET'),{code:options.error6}));return Promise.resolve(options.v6??['2606:4700:4700::1111'])}
  cancel(){calls.cancel++}
 }
 class Agent{constructor(opts){calls.agentOptions.push(opts)}destroy(){calls.agentDestroyed++}}
 function request(opts,callback){
  calls.requests.push(opts);const req=new EventEmitter();req.destroy=()=>{calls.requestDestroyed++;req.destroyed=true}
  req.end=()=>queueMicrotask(()=>{
   if(req.destroyed)return
   if(options.requestError){req.emit('error',Object.assign(Error(URL_OK+' PRIVATE_TEST_SECRET'),{code:options.requestError}));return}
   if(options.stall==='socket')return
   const socket=new EventEmitter();Object.assign(socket,{encrypted:options.encrypted??true,authorized:options.authorized??true,remotePort:options.remotePort??443,remoteAddress:options.peer??opts.hostname})
   req.emit('socket',socket)
   const certError=opts.checkServerIdentity(opts.hostname,{subjectaltname:'DNS:'+HOST});if(certError){req.emit('error',certError);return}
   if(!options.skipSecure)socket.emit('secureConnect')
   if(req.destroyed||options.stall==='headers')return
   const res=new EventEmitter();Object.assign(res,{statusCode:options.status??200,headers:options.headers??{},complete:false})
   res.destroy=()=>{calls.responseDestroyed++;res.destroyed=true}
   callback(res)
   if(res.destroyed||options.stall==='body')return
   queueMicrotask(async()=>{
    for(const b of options.chunks??[options.bytes??WEBP]){if(res.destroyed)return;calls.chunks++;res.emit('data',b);if(options.onChunk)options.onChunk(calls.chunks);await Promise.resolve()}
    if(res.destroyed)return
    if(options.interrupt){if(options.interrupt==='error')res.emit('error',Error(URL_OK));else res.emit(options.interrupt);return}
    res.complete=options.complete??true;res.emit('end');res.emit('close')
   })
  });return req
 }
 function fakeSharp(buffer,opts){
  calls.sharp.push({buffer,opts})
  if(options.realSharp)return require('sharp')(buffer,opts)
  if(options.sharpThrows)throw Error(URL_OK+' PRIVATE_TEST_SECRET')
  return {destroy(){calls.decoderDestroyed++},async metadata(){calls.metadata=true;if(options.metadataHang)return new Promise(()=>{});if(options.metadataError)throw Error(URL_OK+' PRIVATE_TEST_SECRET');return {format:options.format??'webp',width:options.width??64,height:options.height??64,...(options.pages!==undefined?{pages:options.pages}:{})}}}
 }
 const exports={};vm.runInNewContext(compiled,{exports,Buffer,URL,Error,AbortSignal,AbortController,console:{log(){assert.fail('No logs')},warn(){assert.fail('No logs')},error(){assert.fail('No logs')}},setTimeout(fn,ms){calls.timers.push(ms);timers.set(++timerId,fn);return timerId},clearTimeout(id){calls.cleared++;timers.delete(id)},require(id){
  if(id==='node:dns/promises')return {Resolver}
  if(id==='node:https')return {Agent,request}
  if(id==='node:net')return require(id)
  if(id==='node:tls')return {checkServerIdentity(host,cert){calls.tlsNames.push(host);assert.equal(host,HOST);return options.certError?Error(URL_OK+' PRIVATE_TEST_SECRET'):require('node:tls').checkServerIdentity(host,cert)}}
  if(id==='sharp')return fakeSharp
  throw Error('Unexpected dependency '+id)
 }},{filename:'lib/image-download.ts'})
 return {api:exports,calls,fireTimeout(){for(const fn of [...timers.values()])fn()},get activeTimers(){return timers.size}}
}
async function denied(options,code){const h=fixture(options);await assert.rejects(h.api.downloadRunwareImage(URL_OK),e=>{assert.match(e.message,code);assert.doesNotMatch(e.message,/PRIVATE_TEST_SECRET|signature=|https?:|synthetic/);return true});assert.equal(h.activeTimers,0);return h}

for(const url of ['http://im.runware.ai/a','https://evil.invalid/a','https://im.runware.ai.evil.invalid/a','https://sub.im.runware.ai/a','https://im.runware.ai:444/a','https://user:PRIVATE_TEST_SECRET@im.runware.ai/a','https://@im.runware.ai/a','https://im.runware.ai/a#secret','https://127.0.0.1/a','https://[::1]/a','https://im.runware.ai/a b','https://im.runware.ai/\\evil.invalid/a','not a URL',''])test('URL rejected before DNS: '+url.split('?')[0],async()=>{
 const h=fixture();await assert.rejects(h.api.downloadRunwareImage(url),/runware_download_invalid_url/);assert.equal(h.calls.dns.length,0);assert.equal(h.calls.requests.length,0);assert.equal(h.activeTimers,0)
})

test('HTTPS 443 literal destination, original Host/SNI, TLS identity and proxy isolation are explicit',async()=>{
 const h=fixture(),r=await h.api.downloadRunwareImage('https://im.runware.ai:443/a?signature=PRIVATE_TEST_SECRET'),o=h.calls.requests[0]
 assert.equal(o.hostname,'8.8.8.8');assert.equal(o.family,4);assert.equal(o.port,443);assert.equal(o.servername,HOST);assert.equal(o.rejectUnauthorized,true);assert.equal(o.minVersion,'TLSv1.2');assert.equal(o.headers.Host,HOST);assert.equal(o.headers['Accept-Encoding'],'identity');assert.equal(o.method,'GET');assert.equal(o.path,'/a?signature=PRIVATE_TEST_SECRET')
 assert.deepEqual(Object.keys(h.calls.agentOptions[0].proxyEnv),[]);assert.equal(h.calls.agentOptions[0].keepAlive,false);assert.equal(h.calls.agentOptions[0].maxCachedSessions,0)
 assert.equal(h.calls.dns.length,2);assert.deepEqual(h.calls.tlsNames,[HOST]);assert.equal(h.calls.requests.length,1)
 assert.equal(r.contentType,'image/webp');assert.equal(r.width,64);assert.equal(r.height,64);assert.deepEqual(r.buffer,WEBP)
 assert.equal(h.calls.sharp[0].opts.limitInputPixels,16000000);assert.equal(h.calls.sharp[0].opts.failOn,'error');assert.equal(h.calls.sharp[0].opts.pages,1)
 assert.equal(h.activeTimers,0);assert.equal(h.calls.agentDestroyed,1)
})

const bad4=['0.0.0.0','0.255.0.1','10.0.0.1','100.64.0.1','100.100.100.200','100.127.255.254','127.0.0.1','169.254.169.254','169.254.170.2','172.16.0.1','172.31.255.254','192.0.0.192','192.0.2.1','192.31.196.1','192.52.193.1','192.175.48.1','192.88.99.1','192.168.1.1','198.18.0.1','198.19.255.1','198.51.100.1','203.0.113.1','224.0.0.1','239.255.255.250','240.0.0.1','255.255.255.255','168.63.129.16','127.1','0177.0.0.1','2130706433']
for(const ip of bad4)test('DNS denies IPv4 special/private/reserved: '+ip,async()=>{const h=await denied({v4:[ip],v6:[]},/dns_target_denied/);assert.equal(h.calls.requests.length,0)})
const bad6=['::','::1','::ffff:127.0.0.1','::ffff:8.8.8.8','::7f00:1','64:ff9b::7f00:1','64:ff9b:1::a00:1','100::1','fc00::1','fd00:ec2::254','fe80::1','fe80::1%eth0','fec0::1','ff02::1','2001::1','2001:2::1','2001:10::1','2001:20::1','2001:db8::1','2002:7f00:1::1','3ffe::1','3fff::1','2620:4f:8000::1','5f00::1']
for(const ip of bad6)test('DNS denies IPv6 special/private/reserved: '+ip,async()=>{const h=await denied({v4:[],v6:[ip]},/dns_target_denied/);assert.equal(h.calls.requests.length,0)})
for(const answers of [{v4:['8.8.8.8','127.0.0.1'],v6:[]},{v4:['8.8.8.8'],v6:['fd00::1']},{v4:['10.0.0.1'],v6:['2606:4700:4700::1111']},{v4:['2606:4700:4700::1111'],v6:[]}])test('mixed/incorrect DNS answers fail closed: '+JSON.stringify(answers),async()=>{assert.equal((await denied(answers,/dns_target_denied/)).calls.requests.length,0)})
for(const code of ['SERVFAIL','ETIMEOUT','ENOTFOUND'])test('DNS errors fail closed without connecting: '+code,async()=>{assert.equal((await denied({error6:code},/runware_download_dns/)).calls.requests.length,0)})
test('empty DNS does not permit a connection',async()=>{assert.equal((await denied({v4:[],v6:[]},/runware_download_dns/)).calls.requests.length,0)})
test('AAAA-only public answer preserves IPv6 and accepts canonical peer representation',async()=>{
 const h=fixture({error4:'ENODATA',v6:['2606:4700:4700::1111'],peer:'2606:4700:4700:0:0:0:0:1111'});await h.api.downloadRunwareImage(URL_OK);assert.equal(h.calls.requests[0].family,6)
})
test('IPv4-mapped socket representation is compared to its pinned IPv4, never admitted as DNS input',async()=>{await fixture({peer:'::ffff:8.8.8.8'}).api.downloadRunwareImage(URL_OK)})
test('a second DNS lookup is forbidden rather than trusting a rebound answer',async()=>{
 const h=fixture();await h.api.downloadRunwareImage(URL_OK);const o=h.calls.requests[0];let called=false;o.lookup(HOST,{},err=>{called=true;assert.match(err.message,/dns_relookup/)});assert.equal(called,true);assert.equal(h.calls.dns.length,2)
})

for(const options of [{peer:'127.0.0.1'},{peer:'8.8.4.4'},{peer:'::ffff:127.0.0.1'},{remotePort:80},{authorized:false},{encrypted:false},{skipSecure:true}])test('TLS/socket mismatch rejected: '+JSON.stringify(options),async()=>{const h=await denied(options,/tls/);assert.equal(h.calls.sharp.length,0);assert.ok(h.calls.requestDestroyed)})
test('TLS hostname/certificate rejection is safe and not bypassed',async()=>{const h=await denied({certError:true},/tls/);assert.deepEqual(h.calls.tlsNames,[HOST]);assert.equal(h.calls.sharp.length,0)})
for(const code of ['CERT_HAS_EXPIRED','ERR_TLS_CERT_ALTNAME_INVALID','DEPTH_ZERO_SELF_SIGNED_CERT','ECONNRESET'])test('native transport error is sanitized: '+code,async()=>{await denied({requestError:code},/runware_download_(tls|transport)/)})
for(const status of [301,302,303,307,308,404,500,206])test('HTTP status never redirects/retries: '+status,async()=>{const h=await denied({status,headers:{location:'http://169.254.169.254/PRIVATE_TEST_SECRET'}},/http_status/);assert.equal(h.calls.requests.length,1);assert.equal(h.calls.sharp.length,0)})

test('declared excessive body rejected before reading bytes or parsing',async()=>{const h=await denied({headers:{'content-length':String(MAX+1)}},/too_large/);assert.equal(h.calls.chunks,0);assert.equal(h.calls.sharp.length,0)})
test('stream without Content-Length is stopped at the byte limit',async()=>{const h=await denied({chunks:[Buffer.alloc(MAX),Buffer.from('x'),WEBP]},/too_large/);assert.equal(h.calls.chunks,2);assert.equal(h.calls.sharp.length,0)})
test('incorrect small Content-Length cannot bypass incremental accounting',async()=>{await denied({headers:{'content-length':'1'},bytes:WEBP},/invalid_length/)})
test('exact 16 MiB input is permitted before metadata validation',async()=>{const body=Buffer.alloc(MAX);WEBP.copy(body);const h=fixture({bytes:body,headers:{'content-length':String(MAX)}});assert.equal((await h.api.downloadRunwareImage(URL_OK)).buffer.length,MAX)})
for(const length of ['-1','1.5','1e3',' 12','9007199254740992',['12','12']])test('invalid Content-Length: '+JSON.stringify(length),async()=>{await denied({headers:{'content-length':length}},/invalid_length/)})
for(const interrupt of ['error','aborted','close'])test('interrupted stream is never accepted: '+interrupt,async()=>{assert.equal((await denied({interrupt},/interrupted/)).calls.sharp.length,0)})
test('incomplete HTTP framing rejects even when image header was obtained',async()=>{await denied({complete:false},/interrupted/)})
test('premature EOF against declared length rejects',async()=>{await denied({headers:{'content-length':String(WEBP.length+10)}},/interrupted/)})
test('compressed HTTP transfer is not silently decompressed',async()=>{await denied({headers:{'content-encoding':'gzip'}},/content_encoding/)})

for(const stall of ['socket','headers','body'])test('30 second total deadline destroys stalled '+stall,async()=>{
 const h=fixture({stall}),pending=h.api.downloadRunwareImage(URL_OK);await tick();assert.deepEqual(h.calls.timers,[30000]);h.fireTimeout();await assert.rejects(pending,/runware_download_timeout/);assert.ok(h.calls.requestDestroyed);assert.ok(h.calls.agentDestroyed);assert.equal(h.activeTimers,0)
})
test('deadline includes DNS and cancels pending resolver work',async()=>{const h=fixture({dnsHang:true}),pending=h.api.downloadRunwareImage(URL_OK);await tick();h.fireTimeout();await assert.rejects(pending,/timeout/);assert.ok(h.calls.cancel);assert.equal(h.calls.requests.length,0)})
test('deadline includes metadata and destroys the decoder',async()=>{const h=fixture({metadataHang:true}),pending=h.api.downloadRunwareImage(URL_OK);await tick();assert.equal(h.calls.metadata,true);h.fireTimeout();await assert.rejects(pending,/timeout/);assert.ok(h.calls.decoderDestroyed);assert.equal(h.activeTimers,0)})
test('already-aborted caller starts no DNS or request and never leaks its reason',async()=>{const c=new AbortController();c.abort(Error(URL_OK));const h=fixture();await assert.rejects(h.api.downloadRunwareImage(URL_OK,c.signal),/runware_download_cancelled/);assert.equal(h.calls.dns.length,0)})
for(const stage of ['dns','body','metadata'])test('caller cancellation is effective during '+stage,async()=>{
 const c=new AbortController(),h=fixture(stage==='dns'?{dnsHang:true}:stage==='body'?{stall:'body'}:{metadataHang:true}),pending=h.api.downloadRunwareImage(URL_OK,c.signal);await tick();c.abort(Error('PRIVATE_TEST_SECRET'));await assert.rejects(pending,/runware_download_cancelled/);assert.equal(h.activeTimers,0);if(stage==='dns')assert.ok(h.calls.cancel);else assert.ok(h.calls.requestDestroyed)
})
test('cancellation between chunks prevents remaining bytes and parsing',async()=>{const c=new AbortController(),h=fixture({chunks:[WEBP,WEBP,WEBP],onChunk:n=>{if(n===1)c.abort()}});await assert.rejects(h.api.downloadRunwareImage(URL_OK,c.signal),/cancelled/);assert.equal(h.calls.chunks,1);assert.equal(h.calls.sharp.length,0)})

for(const options of [{width:4097},{height:4097},{width:4096,height:4096},{width:0},{height:-1},{width:NaN},{pages:2},{format:'svg'},{format:'jpeg'}])test('metadata format/dimensions rejected: '+JSON.stringify(options),async()=>{await denied(options,/invalid_image/)})
test('exact 16 decimal megapixels are accepted',async()=>{const h=fixture({width:4000,height:4000});assert.equal((await h.api.downloadRunwareImage(URL_OK)).width,4000)})
test('4096 side within the pixel budget is accepted',async()=>{assert.equal((await fixture({width:4096,height:3906}).api.downloadRunwareImage(URL_OK)).width,4096)})
for(const bytes of [Buffer.from('<svg>PRIVATE_TEST_SECRET</svg>'),Buffer.from('GIF89a'),Buffer.from('<html>PRIVATE_TEST_SECRET</html>'),Buffer.alloc(0)])test('unsupported image signature is rejected before Sharp: '+bytes.length,async()=>{const h=await denied({bytes},/invalid_image/);assert.equal(h.calls.sharp.length,0)})
for(const format of ['png','jpeg'])test('sniffed '+format+' determines MIME rather than an untrusted response header',async()=>{const h=fixture({bytes:format==='png'?PNG:JPEG,format,headers:{'content-type':'application/octet-stream'}});assert.equal((await h.api.downloadRunwareImage(URL_OK)).contentType,'image/'+format)})
for(const options of [{metadataError:true},{sharpThrows:true}])test('decoder exceptions do not leak upstream content: '+JSON.stringify(options),async()=>{await denied(options,/runware_download_unavailable/)})
for(const signal of [{},null,'PRIVATE_TEST_SECRET'])test('invalid caller signal yields only a safe error: '+String(signal),async()=>{const h=fixture();await assert.rejects(h.api.downloadRunwareImage(URL_OK,signal),e=>{assert.match(e.message,/^runware_download_/);assert.doesNotMatch(e.message,/PRIVATE_TEST_SECRET/);return true})})

test('real Sharp metadata validates synthetic JPEG, PNG and WebP without network or conversion in downloader',async()=>{
 const sharp=require('sharp')
 for(const format of ['jpeg','png','webp']){
  const bytes=await sharp({create:{width:48,height:64,channels:3,background:'#407080'}})[format]().toBuffer()
  const h=fixture({bytes,realSharp:true}),r=await h.api.downloadRunwareImage(URL_OK)
  assert.equal(r.width,48);assert.equal(r.height,64);assert.equal(r.contentType,'image/'+format);assert.deepEqual(r.buffer,bytes)
 }
})
