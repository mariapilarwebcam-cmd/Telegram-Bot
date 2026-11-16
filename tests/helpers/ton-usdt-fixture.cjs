// No credentials, network, DB, env loading or application routes.
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const core = require('@ton/core')
const { Address, beginCell, Dictionary, storeTransaction, storeMessage } = core
const moduleCache = new Map()
function loadTs(name) {
  if (moduleCache.has(name)) return moduleCache.get(name)
  const exports = {}
  moduleCache.set(name, exports)
  vm.runInNewContext(ts.transpileModule(readFileSync(
    path.resolve(__dirname, '../../lib/' + name + '.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, {
    exports, Buffer, AbortSignal, AbortController, setTimeout, clearTimeout,
    require(id) {
      if (id === '@ton/core') return core
      if (id === './ton-usdt-verifier') return loadTs('ton-usdt-verifier')
      throw Error('Unexpected module ' + id)
    },
  })
  return exports
}
const { verifyTonVipPayment } = loadTs('ton-vip-verifier')
const { verifyTonUsdtTransfer, discoverAndVerifyTonUsdtPayment, createTonVerificationBudget } = loadTs('ton-usdt-verifier')
const addr = n => new Address(0, Buffer.alloc(32, n))
const owner = addr(1)
const wallet = addr(2)
const sender = addr(3)
const invoice = {
  reference: 'VIP_weekly_123_987', telegramId: '123', plan: 'weekly', expectedAmountUnits: 2000000,
}

function transfer(reference = invoice.reference, amount = 2000000n, nonce = 1, inline = false) {
  const payload = beginCell().storeUint(0, 32).storeStringTail(reference).endCell()
  const builder = beginCell().storeUint(0x178d4519, 32).storeUint(99, 64)
    .storeCoins(amount).storeAddress(sender).storeAddress(null).storeCoins(0).storeBit(!inline)
  if (inline) builder.storeSlice(payload.beginParse())
  else builder.storeRef(payload)
  return {
    info: {
      type: 'internal', ihrDisabled: true, bounce: true, bounced: false,
      src: sender, dest: wallet, value: { coins: 1000000n },
      ihrFee: 0n, forwardFee: 0n, createdLt: BigInt(nonce), createdAt: 100,
    },
    body: builder.endCell(),
  }
}

let lt = 1n
function transaction(account, incoming, outgoing = [], patch = {}) {
  const dict = Dictionary.empty(Dictionary.Keys.Uint(15), {
    serialize(message, builder) {
      builder.storeRef(beginCell().store(storeMessage(message)).endCell())
    },
    parse(slice) { return core.loadMessage(slice.loadRef().beginParse()) },
  })
  outgoing.forEach((msg, i) => dict.set(i, msg))
  const description = {
    type: 'generic', creditFirst: false, aborted: false, destroyed: false,
    computePhase: {
      type: 'vm', success: true, messageStateUsed: false, accountActivated: false,
      gasFees: 0n, gasUsed: 1n, gasLimit: 100n, mode: 0, exitCode: 0,
      vmSteps: 1, vmInitStateHash: 0n, vmFinalStateHash: 0n,
    },
  }
  const data = {
    address: BigInt(`0x${account.hash.toString('hex')}`), lt: lt++,
    prevTransactionHash: 0n, prevTransactionLt: 0n, now: 100,
    outMessagesCount: outgoing.length, oldStatus: 'active', endStatus: 'active',
    inMessage: incoming, outMessages: dict, totalFees: { coins: 0n },
    stateUpdate: { oldHash: Buffer.alloc(32), newHash: Buffer.alloc(32) },
    description, ...patch,
  }
  const cell = beginCell().store(storeTransaction(data)).endCell()
  return {
    hash: cell.hash().toString('hex'), success: true, aborted: false, destroyed: false,
    account: { address: account.toRawString() }, block: '(0,8000000000000000,123)',
    raw: cell.toBoc().toString('hex'),
  }
}

function fixture(messages = [transfer()], options = {}) {
  const children = messages.map(message => ({
    transaction: transaction(message.info.dest, message), children: [],
  }))
  const root = {
    transaction: transaction(sender, undefined, messages), children,
  }
  const transactions = new Map([root, ...children].map(node => [node.transaction.hash, node.transaction]))
  const calls = []
  const dependencies = {
    recipient: owner.toString(),
    isPaymentProcessed: async () => false,
    async fetch(url, init) {
      const u = new URL(url)
      assert.equal(u.origin, 'https://tonapi.io')
      assert.equal(init.redirect, 'error')
      calls.push(u.pathname)
      let body
      let status = 200
      if (u.pathname.endsWith('/events')) {
        body = { events: [{ event_id: root.transaction.hash, actions: [{
          type: 'JettonTransfer', JettonTransfer: { comment: options.reference ?? invoice.reference },
        }] }] }
      } else if (u.pathname.endsWith('/methods/get_wallet_address')) {
        assert.equal(u.searchParams.get('args'), owner.toRawString())
        assert.ok(decodeURIComponent(u.pathname).includes(
          Address.parse('EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs').toRawString()))
        body = { success: true, exit_code: 0, stack: [{
          type: 'cell', cell: beginCell().storeAddress(wallet).endCell().toBoc().toString('hex'),
        }] }
      } else if (u.pathname.includes('/traces/')) body = root
      else if (u.pathname.includes('/blockchain/transactions/')) {
        body = transactions.get(u.pathname.split('/').pop())
        if (!body) status = 404
      } else assert.fail(`Unexpected request ${url}`)
      if (options.response) ({ body, status } = options.response(u, body, status))
      return new Response(JSON.stringify(body), { status })
    },
  }
  return { root, transactions, dependencies, calls,
    verify: (inv = invoice) => verifyTonVipPayment(dependencies, inv, root.transaction.hash),
    verifyUsdt: (inv = invoice) => verifyTonUsdtTransfer(dependencies, inv, root.transaction.hash),
    discover: (inv = invoice) => discoverAndVerifyTonUsdtPayment(dependencies, inv) }
}


module.exports = { loadTs, fixture, transfer, transaction, addr, owner, wallet, sender, invoice,
  verifyTonUsdtTransfer, discoverAndVerifyTonUsdtPayment, createTonVerificationBudget }
