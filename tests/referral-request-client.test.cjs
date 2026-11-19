const {test}=require('node:test'),assert=require('node:assert/strict')
const {loader}=require('./helpers/crypto-invoice-harness.cjs')
const {submitReferral,pendingReferralCode}=loader()('lib/referral-request-client.ts')
function store(){const map=new Map();return{getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}}
const owner='123',code='CODE',key='taboo_ref_'+owner+'_'+code
for(const kind of ['network','http','malformed','legacy'])test('client '+kind+' is not durable and retains pending intent',async()=>{
 const storage=store();let calls=0
 const send=async(_url,init)=>{calls++;assert.equal(init.redirect,'error');if(kind==='network')throw Error('lost response');if(kind==='http')return Response.json({error:'unavailable'},{status:503});if(kind==='malformed')return new Response('not JSON');return Response.json({ok:true})}
 await assert.rejects(submitReferral({owner,code,storage,send}));assert.equal(storage.getItem(key),null);assert.equal(pendingReferralCode(storage,owner),code);assert.equal(calls,1)
})
test('only fresh server acknowledgements confirm retries; stored markers are not proof',async()=>{
 const storage=store();let calls=0
 const send=async()=>{calls++;return Response.json({ok:true,durable:true,already:true})}
 await submitReferral({owner,code,storage,send});await submitReferral({owner,code,storage,send})
 assert.equal(calls,2);assert.equal(storage.getItem(key),'confirmed:v2');assert.equal(pendingReferralCode(storage,owner),null)
})
test('legacy early marker1 does not suppress recovery',async()=>{
 const storage=store();storage.setItem(key,'1');let calls=0
 await submitReferral({owner,code,storage,send:async()=>{calls++;return Response.json({ok:true,durable:true})}})
 assert.equal(calls,1);assert.equal(storage.getItem(key),'confirmed:v2')
})
test('late confirmation cannot erase another pending referral intent',async()=>{
 const storage=store();let release;const wait=new Promise(r=>{release=r})
 const first=submitReferral({owner,code,storage,send:async()=>{await wait;return Response.json({ok:true,durable:true})}})
 await assert.rejects(submitReferral({owner,code:'OTHER',storage,send:async()=>{throw Error('unavailable')}}))
 release();await first;assert.equal(pendingReferralCode(storage,owner),'OTHER')
})
test('storage failure blocks sending rather than losing the request',async()=>{
 let calls=0;const storage=store();storage.setItem=()=>{throw Error('storage unavailable')}
 await assert.rejects(submitReferral({owner,code,storage,send:async()=>{calls++}}),/storage unavailable/)
 assert.equal(calls,0)
})

test('UserContext preserves the Next client directive before imports',()=>{
 const fs=require('fs'),ts=require('typescript'),source=fs.readFileSync('lib/UserContext.tsx','utf8')
 const ast=ts.createSourceFile('context.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
 assert.equal(ast.statements[0].expression?.text,'use client')
})
