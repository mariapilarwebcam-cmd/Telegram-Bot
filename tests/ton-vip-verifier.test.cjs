const assert = require('node:assert/strict')
const { test } = require('node:test')
const { fixture, transfer, transaction, addr, wallet, owner, invoice } = require('./helpers/ton-usdt-fixture.cjs')

test('valid receiving transaction yields canonical per-transfer identity and actual amount', async () => {
  const f = fixture()
  const result = await f.verify()
  assert.equal(result.status, 'verified')
  assert.equal(result.evidence.providerPaymentId, f.root.children[0].transaction.hash)
  assert.equal(result.evidence.paidAmountUnits, 2000000)
  assert.equal(result.evidence.telegramId, '123')
  assert.ok(result.evidence.paymentScope.startsWith('ton:mainnet:jetton:'))
})

test('inline forward payload and tolerance boundary accepted, no new upper cap', async () => {
  for (const amount of [1999000n, 9000000000n]) {
    const f = fixture([transfer(invoice.reference, amount, 1, true)])
    assert.equal((await f.verify()).status, 'verified')
  }
})

test('underpayment, zero and unsafe amount rejected', async () => {
  for (const amount of [1998999n, 0n, 9007199254740992n]) {
    assert.equal((await fixture([transfer(invoice.reference, amount)]).verify()).status, 'rejected')
  }
})

test('reference and receiving wallet must match; forged action annotations ignored', async () => {
  assert.equal((await fixture([transfer('VIP_weekly_999_987')]).verify()).status, 'rejected')
  const message = transfer()
  message.info.dest = addr(9)
  const f = fixture([message])
  f.root.actions = [{ type: 'JettonTransfer', status: 'ok', JettonTransfer: { comment: invoice.reference } }]
  assert.equal((await f.verify()).status, 'rejected')
})

test('multiple transfers in one trace keep independent transaction identities, unaffected by reordering', async () => {
  const second = { ...invoice, reference: 'VIP_weekly_123_other' }
  const f = fixture([transfer(), transfer(second.reference, 2500000n, 2)])
  const a = await f.verify()
  const b = await f.verify(second)
  assert.equal(a.status, 'verified')
  assert.equal(b.status, 'verified')
  assert.notEqual(a.evidence.providerPaymentId, b.evidence.providerPaymentId)
  f.root.children.reverse()
  assert.equal((await f.verify()).evidence.providerPaymentId, a.evidence.providerPaymentId)
})

test('multiple transfers for one invoice rejected as ambiguous; same query_id is not identity', async () => {
  assert.equal((await fixture([transfer(), transfer(invoice.reference, 2000000n, 2)]).verify()).reason,
    'ambiguous_payment')
})

test('already processed identity rejected; lookup errors fail closed', async () => {
  const f = fixture()
  f.dependencies.isPaymentProcessed = async (scope, id) => {
    assert.equal(id, f.root.children[0].transaction.hash)
    assert.ok(scope.includes('mainnet'))
    return true
  }
  assert.equal((await f.verify()).reason, 'duplicate_payment')
  f.dependencies.isPaymentProcessed = async () => { throw new Error('DB unavailable') }
  assert.equal((await f.verify()).status, 'rejected')
})

test('duplicate transaction nodes rejected', async () => {
  const f = fixture()
  f.root.children.push(f.root.children[0])
  assert.equal((await f.verify()).reason, 'duplicate_transaction')
})

test('emulated root or child rejected', async () => {
  for (const child of [false, true]) {
    const f = fixture()
    ;(child ? f.root.children[0] : f.root).emulated = true
    assert.equal((await f.verify()).reason, 'trace_not_finalized')
  }
})

test('missing children, omitted chain transactions or unlinked messages cannot imply finality', async () => {
  const f = fixture()
  f.root.children = []
  assert.equal((await f.verify()).reason, 'trace_not_finalized')
  const g = fixture()
  g.transactions.delete(g.root.children[0].transaction.hash)
  assert.equal((await g.verify()).reason, 'not_found_or_incomplete')
  const h = fixture()
  const replaced = transaction(wallet, transfer(invoice.reference, 2000000n, 333))
  h.transactions.set(replaced.hash, replaced)
  h.root.children[0].transaction = replaced
  assert.equal((await h.verify()).reason, 'unlinked_or_duplicate_message')
})

test('provider success false or raw BOC tampering rejected', async () => {
  const f = fixture()
  f.root.children[0].transaction.success = false
  assert.equal((await f.verify()).reason, 'unsuccessful_transaction')
  const g = fixture()
  g.root.children[0].transaction.raw = g.root.transaction.raw
  assert.equal((await g.verify()).reason, 'transaction_hash_mismatch')
})

test('failed underlying VM rejected even if provider claims success', async () => {
  const f = fixture()
  const failed = transaction(wallet, transfer(), [], {
    description: {
      type: 'generic', creditFirst: false, aborted: true, destroyed: false,
      computePhase: { type: 'skipped', reason: 'no-gas' },
    },
  })
  f.transactions.set(failed.hash, failed)
  f.root.children[0].transaction = failed
  assert.equal((await f.verify()).reason, 'unsuccessful_transaction')
})

test('bounced inbound message rejected', async () => {
  const msg = transfer()
  msg.info.bounced = true
  assert.equal((await fixture([msg]).verify()).status, 'rejected')
})

test('unproven USDT wallet, provider outage and malformed responses fail closed', async () => {
  for (const change of [
    () => ({ body: { success: false }, status: 200 }),
    () => ({ body: {}, status: 503 }),
    () => ({ body: null, status: 200 }),
  ]) assert.equal((await fixture(undefined, { response: change }).verify()).status, 'rejected')
})

test('invalid invoice or testnet recipient rejected before provider calls', async () => {
  const f = fixture()
  assert.equal((await f.verify({ ...invoice, expectedAmountUnits: NaN })).reason, 'invalid_invoice')
  assert.equal(f.calls.length, 0)
  f.dependencies.recipient = owner.toString({ testOnly: true })
  assert.equal((await f.verify()).reason, 'wrong_network')
  assert.equal(f.calls.length, 0)
})