const {test}=require('node:test')
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript')
const {loader}=require('./helpers/crypto-invoice-harness.cjs')
const client=loader()('lib/crypto-request-client.ts')
function memory(){
 const values=new Map()
 return {values,getItem:key=>values.get(key)??null,setItem:(key,v)=>values.set(key,v),removeItem:key=>values.delete(key)}
}
function controller(storage,options={}){
 const source=fs.readFileSync(path.join(__dirname,'../app/shop/page.tsx'),'utf8')
 const start=source.indexOf('  const buyWithCrypto ='),end=source.indexOf('  useEffect(()=>{',start)
 assert.ok(start>=0&&end>start)
 const exports={},calls={issue:[],transfer:0,wallet:0,poll:[],alerts:[]}
 const sandbox={exports,...client,localStorage:storage,sessionVersion:1,user:{telegram_id:'123'},cryptoSubmitting:{current:false},premiumCategory:'gems',lang:'es',
  setPurchasing(){},setCryptoRecovery(){},startPolling:(...a)=>calls.poll.push(a),alert:s=>calls.alerts.push(s),
  tonConnectUI:{connected:true,account:{address:'synthetic-sender'},sendTransaction:async()=>{
    calls.wallet++;if(options.walletError)throw Error('Synthetic lost wallet response')
  }},
  tgFetch:async(url,init)=>{
    const body=JSON.parse(init.body)
    if(url.includes('create-crypto-invoice')){
      calls.issue.push(body)
      if(options.issueError && calls.issue.length===1)throw Error('Synthetic lost issuance answer')
      return {ok:true,json:async()=>options.knownReceipt?{status:'pending',reference:'saved-reference'}:
        {payment_data:{reference:'saved-reference',amount:1,recipientAddr:'saved-recipient'}}}
    }
    calls.transfer++
    return {ok:true,json:async()=>({address:'saved-wallet',amount:'60000000',payload:'synthetic'})}
  }
 }
 const code=ts.transpileModule(source.slice(start,end)+'\nexports.buy=buyWithCrypto;',{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}
 }).outputText
 vm.runInNewContext(code,sandbox)
 return {buy:exports.buy,calls}
}
test('same intent survives issuance failure and reload with the same request_id',async()=>{
 const storage=memory(),a=controller(storage,{issueError:true})
 await a.buy(1)
 const pending=client.readCryptoIntent(storage,'123')
 assert.ok(pending.requestId);assert.equal(pending.attempted,false)
 const b=controller(storage)
 await b.buy(1)
 assert.equal(b.calls.issue[0].request_id,a.calls.issue[0].request_id)
 assert.equal(b.calls.wallet,1)
 const reloaded=controller(storage)
 await reloaded.buy(1)
 assert.equal(reloaded.calls.wallet,0);assert.equal(reloaded.calls.issue.length,0)
 assert.equal(reloaded.calls.poll[0][0],'saved-reference')
})
test('lost wallet response preserves identity and never calls wallet again',async()=>{
 const storage=memory(),a=controller(storage,{walletError:true})
 await a.buy(1)
 const before=client.readCryptoIntent(storage,'123')
 assert.equal(before.attempted,true)
 await a.buy(1)
 assert.equal(a.calls.wallet,1)
 assert.equal(client.readCryptoIntent(storage,'123').requestId,before.requestId)
})
test('concurrent clicks in one controller dispatch only once',async()=>{
 const a=controller(memory())
 await Promise.all([a.buy(1),a.buy(1)])
 assert.equal(a.calls.issue.length,1);assert.equal(a.calls.transfer,1);assert.equal(a.calls.wallet,1)
})
test('known server receipt starts reconciliation without transfer or wallet',async()=>{
 const a=controller(memory(),{knownReceipt:true})
 await a.buy(1)
 assert.equal(a.calls.wallet,0);assert.equal(a.calls.transfer,0);assert.equal(a.calls.poll.length,1)
})
test('explicit different intention creates new id and retains the previous reference',async()=>{
 const storage=memory(),a=controller(storage)
 await a.buy(1)
 const old=client.readCryptoIntent(storage,'123')
 await a.buy(2,'messages')
 assert.equal(a.calls.wallet,1)
 client.archiveCryptoIntent(storage,'123')
 const b=controller(storage)
 await b.buy(2,'messages')
 const fresh=client.readCryptoIntent(storage,'123')
 assert.notEqual(fresh.requestId,old.requestId)
 assert.ok([...storage.values.values()].some(s=>s.includes(old.requestId)&&s.includes('saved-reference')))
})
test('stale save never lowers attempted or changes an established reference',()=>{
 const storage=memory(),original=client.selectCryptoIntent(storage,'123','gems',1)
 client.saveCryptoIntent(storage,'123',{...original,reference:'saved-reference',attempted:true})
 client.saveCryptoIntent(storage,'123',{...original,reference:'saved-reference'})
 assert.equal(client.readCryptoIntent(storage,'123').attempted,true)
 assert.throws(()=>client.saveCryptoIntent(storage,'123',{...original,reference:'another-reference'}),/reference_conflict/)
})
test('storage unavailable fails before issuance or any wallet use',async()=>{
 const storage=memory();storage.setItem=()=>{throw Error('Storage full')}
 const a=controller(storage)
 await a.buy(1)
 assert.equal(a.calls.issue.length,0);assert.equal(a.calls.wallet,0)
})
test('reload effect resumes a pending reference without creating another operation',()=>{
 const storage=memory(),intent=client.selectCryptoIntent(storage,'123','gems',1)
 client.saveCryptoIntent(storage,'123',{...intent,reference:'saved-reference',attempted:true})
 const source=fs.readFileSync(path.join(__dirname,'../app/shop/page.tsx'),'utf8')
 const start=source.indexOf('  useEffect(()=>{',source.indexOf('  const buyWithCrypto ='))
 const end=source.indexOf('  const handleExchange =',start),poll=[]
 const code=ts.transpileModule(source.slice(start,end),{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
 vm.runInNewContext(code,{...client,localStorage:storage,sessionVersion:1,user:{telegram_id:'123'},setCryptoRecovery(){},
   startPolling:(...a)=>poll.push(a),useEffect:callback=>callback(),cryptoPollGeneration:{current:0},pollRef:{current:null},clearInterval(){}})
 assert.deepEqual(poll,[['saved-reference',1]])
})
