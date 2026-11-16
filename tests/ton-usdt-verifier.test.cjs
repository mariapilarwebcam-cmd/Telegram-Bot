const assert = require('node:assert/strict')
const { test } = require('node:test')
const { fixture, transfer, invoice, addr, createTonVerificationBudget } = require('./helpers/ton-usdt-fixture.cjs')

test('discovery verifies canonical receipt, not summary amount/status/token assertions', async () => {
  const f = fixture(undefined, { response: (u, body, status) => {
    if (u.pathname.endsWith('/events')) {
      body.events[0].actions[0].JettonTransfer.amount = '999999999garbage'
      body.events[0].actions[0].JettonTransfer.jetton = { address: 'forged' }
      body.events[0].actions[0].status = 'failed'
    }
    return { body, status }
  } })
  const result = await f.discover()
  assert.equal(result.status, 'verified')
  assert.equal(result.evidence.paidAmountUnits, 2000000)
  assert.ok(f.calls.some(p => p.includes('/blockchain/transactions/')))
})

test('decoded successful action cannot authorize a wrong receiving wallet', async () => {
  const msg = transfer()
  msg.info.dest = addr(9)
  const result = await fixture([msg]).discover()
  assert.equal(result.status, 'rejected')
})

test('duplicate event/trace hints are deduplicated; duplicate real payments are ambiguous', async () => {
  const f = fixture(undefined, { response: (u, body, status) => {
    if (u.pathname.endsWith('/events')) body.events.push(body.events[0])
    return { body, status }
  } })
  assert.equal((await f.discover()).status, 'verified')
  assert.equal(f.calls.filter(p => p.includes('/traces/')).length, 1)
  assert.equal((await fixture([transfer(), transfer(invoice.reference, 2000000n, 2)]).discover()).reason, 'ambiguous_payment')
})

test('two different verified traces for the same reference are rejected', async () => {
  const a = fixture(), b = fixture([transfer(invoice.reference, 2000000n, 7)])
  const fetchA = a.dependencies.fetch, fetchB = b.dependencies.fetch
  a.dependencies.fetch = async (url, init) => {
    const u = new URL(url)
    if (u.pathname.endsWith('/events')) return new Response(JSON.stringify({ events:
      [a,b].map(f => ({ event_id:f.root.transaction.hash, actions:[{type:'JettonTransfer',JettonTransfer:{comment:invoice.reference}}] }))
    }))
    if (url.endsWith(b.root.transaction.hash) || b.transactions.has(u.pathname.split('/').pop())) return fetchB(url, init)
    return fetchA(url, init)
  }
  assert.equal((await a.discover()).reason, 'ambiguous_payment')
})

test('an incomplete second candidate prevents acceptance of the first valid payment', async () => {
  const f = fixture(undefined, { response: (u, body, status) => {
    if (u.pathname.endsWith('/events')) body.events.push({
      event_id:'a'.repeat(64), actions:[{type:'JettonTransfer',JettonTransfer:{comment:invoice.reference}}]
    })
    if (u.pathname.endsWith('a'.repeat(64))) return {body:{},status:404}
    return { body,status }
  } })
  assert.equal((await f.discover()).reason, 'not_found_or_incomplete')
})

test('discovery rejects missing/invalid trace IDs and malformed provider responses', async () => {
  for (const patch of [
    body => { delete body.events[0].event_id },
    body => { body.events[0].event_id = '../bad' },
    body => { body.events = {} },
    body => { body.events[0].actions = null },
  ]) {
    const f = fixture(undefined,{ response:(u,body,status)=>{
      if(u.pathname.endsWith('/events')) patch(body)
      return {body,status}
    } })
    assert.equal((await f.discover()).status,'rejected')
  }
})

test('positive safe integer amounts and tolerance are checked from raw BOC', async () => {
  for(const amount of [0n,1998999n,9007199254740992n]){
    assert.equal((await fixture([transfer(invoice.reference,amount)]).discover()).status,'rejected')
  }
  for(const amount of [1999000n,9007199254740991n]){
    assert.equal((await fixture([transfer(invoice.reference,amount)]).discover()).status,'verified')
  }
})

test('request, node, candidate and byte budgets fail closed', async () => {
  for(const patch of [{requestsRemaining:1},{nodesRemaining:0},{bytesRemaining:1}]){
    const f=fixture()
    f.dependencies.budget={...createTonVerificationBudget(),...patch}
    assert.equal((await f.discover()).status,'rejected')
  }
  const f=fixture(undefined,{response:(u,body,status)=>{
    if(u.pathname.endsWith('/events')) body.events=Array.from({length:9},(_,i)=>({
      event_id:String(i).repeat(64),actions:[{type:'JettonTransfer',JettonTransfer:{comment:invoice.reference}}]
    }))
    return {body,status}
  }})
  assert.equal((await f.discover()).reason,'verification_work_limit')
  assert.equal(f.calls.length,1)
})

test('expired deadline makes zero provider calls', async () => {
  const f=fixture()
  f.dependencies.budget={...createTonVerificationBudget(),deadline:Date.now()-1}
  assert.equal((await f.discover()).reason,'verification_timeout')
  assert.equal(f.calls.length,0)
})

test('deadline bounds fetch even if it ignores abort', async () => {
  const f=fixture()
  f.dependencies.budget={...createTonVerificationBudget(),deadline:Date.now()+30}
  f.dependencies.fetch=()=>new Promise(()=>{})
  const start=Date.now()
  assert.equal((await f.discover()).reason,'verification_timeout')
  assert.ok(Date.now()-start<1000)
})

test('deadline also cancels a stalled response stream', async () => {
  let cancelled=false
  const f=fixture()
  f.dependencies.budget={...createTonVerificationBudget(),deadline:Date.now()+30}
  f.dependencies.fetch=async()=>new Response(new ReadableStream({cancel(){cancelled=true}}))
  assert.equal((await f.discover()).reason,'verification_timeout')
  assert.equal(cancelled,true)
})

test('oversized stream rejected and cancelled before parsing', async () => {
  let cancelled=false
  const f=fixture()
  f.dependencies.fetch=async()=>new Response(new ReadableStream({
    start(c){c.enqueue(new Uint8Array(2*1024*1024+1))},
    cancel(){cancelled=true}
  }))
  assert.equal((await f.discover()).reason,'verification_work_limit')
  assert.equal(cancelled,true)
})

test('friendly/raw recipient forms are equivalent; testnet fails before queries', async () => {
  const f=fixture()
  const {Address}=require('@ton/core')
  f.dependencies.recipient=Address.parse(f.dependencies.recipient).toRawString()
  assert.equal((await f.discover()).status,'verified')
  const g=fixture()
  g.dependencies.recipient=Address.parse(g.dependencies.recipient).toString({testOnly:true})
  assert.equal((await g.discover()).reason,'wrong_network')
  assert.equal(g.calls.length,0)
})

test('all discovery loops are bounded: events and aggregate actions', async () => {
  for (const kind of ['events','actions']) {
    const f=fixture(undefined,{response:(u,body,status)=>{
      if(u.pathname.endsWith('/events')){
        if(kind==='events')body.events=Array.from({length:1001},()=>({actions:[]}))
        else body.events=[{actions:Array.from({length:2001},()=>({type:'Other'}))}]
      }
      return {body,status}
    }})
    assert.equal((await f.discover()).status,'rejected')
    assert.equal(f.calls.length,1)
  }
})
