// Telemetry-only fixtures and SDK stubs: no SDK initialization against real services, no credentials or network.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
function compile(file, deps = {}, env = {}, globals = {}) {
  const exports = {}
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
  } }).outputText, {
    exports, process: { env }, URL, ArrayBuffer, Uint8Array, atob,
    console: { warn() {}, log() { assert.fail('no payload logging') }, error() { assert.fail('no payload logging') } },
    fetch() { assert.fail('no network') },
    require(name) { if (name in deps) return deps[name]; throw Error('Unexpected dependency ' + name) },
    ...globals,
  })
  return exports
}
const api = () => compile('lib/photo-telemetry.ts')
const signed = 'https://' + 'a'.repeat(32) + '.r2.cloudflarestorage.com/photos/private-photos/v1/original/11111111-1111-4111-8111-111111111111.webp?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=FAKEACCESS%2F20261115%2Fauto%2Fs3%2Faws4_request&X-Amz-Signature=FAKESIGNATURE&X-Amz-Expires=120'
const json = value => JSON.stringify(value)
function assertNoAccess(value) {
  const text = json(value)
  assert(!text.includes('FAKESIGNATURE'))
  assert(!text.includes('FAKEACCESS'))
  assert(!text.includes('X-Amz-'))
  assert(!text.includes('r2.cloudflarestorage.com'))
}

test('recursive telemetry clone removes private access while preserving ordinary analytics counters and source', () => {
  const h = api(), original = { event: 'image_generated', properties: { character_id: 1, cost: 20, free: false, source: 'pool', url: signed }, breadcrumbs: [{ data: { response: { url: signed, expires_at: 123 } } }], spans: [{ description: 'GET ' + signed }] }
  const safe = h.sanitizePhotoTelemetry(original)
  assertNoAccess(safe)
  assert.equal(safe.event, original.event)
  assert.equal(safe.properties.cost, 20)
  assert.equal(safe.properties.free, false)
  assert.equal(safe.properties.source, 'pool')
  assert.equal(safe.breadcrumbs[0].data.response.expires_at, 123)
  assert.equal(original.properties.url, signed)
  assert.notEqual(safe, original)
})
for (const text of [signed, 'fetch failed: ' + signed, encodeURIComponent(signed), encodeURIComponent(encodeURIComponent(signed)), signed.replace(/-/g, '\\u002d'), Buffer.from(signed).toString('base64'), '/api/photos/delivery?photo_id=1', 'X-Amz-Credential=ONLYCREDENTIAL', 'x_amz_signature=ONLYSIGNATURE']) {
  test('sensitive URL or encoded payload is redacted: ' + text.slice(0, 28), () => {
    const h = api(), safe = h.sanitizePhotoTelemetry(text)
    assert.equal(safe, h.PRIVATE_PHOTO_TELEMETRY_REDACTED)
  })
}

test('split credential fields and sensitive object keys cannot bypass string URL filtering', () => {
  const source = { headers: { 'X-Amz-Signature': 'FAKESIGNATURE', 'X-Amz-Credential': 'FAKEACCESS', Authorization: 'Bearer FAKEACCESS' }, secret: 'FAKESIGNATURE', accessKeyId: 'FAKEACCESS', [signed]: 'opaque' }
  assertNoAccess(api().sanitizePhotoTelemetry(source))
})

test('cycles, getters, toJSON and throwing proxies fail closed without invoking payload functions', () => {
  let calls = 0
  const h = api(), value = { count: 3, toJSON() { calls++; return signed } }
  value.self = value
  Object.defineProperty(value, 'danger', { enumerable: true, get() { calls++; return signed } })
  const safe = h.sanitizePhotoTelemetry(value)
  assertNoAccess(safe)
  assert.equal(safe.count, 3)
  assert.equal(calls, 0)
  assert.equal(safe.self, h.PRIVATE_PHOTO_TELEMETRY_REDACTED)
  const hostile = new Proxy({}, { ownKeys() { throw Error(signed) } })
  assert.equal(h.sanitizePhotoTelemetry(hostile), null)
})

test('opaque bodies and excessive recursion never return original payloads', () => {
  const h = api()
  assert.equal(h.sanitizePhotoTelemetry(Buffer.from(signed)), h.PRIVATE_PHOTO_TELEMETRY_REDACTED)
  assert.equal(h.sanitizePhotoTelemetry(signed.repeat(1000)), h.PRIVATE_PHOTO_TELEMETRY_REDACTED)
  const top = {}; let next = top
  for (let i = 0; i < 25; i++) next = next.deep = {}
  next.url = signed
  assertNoAccess(h.sanitizePhotoTelemetry(top))
})

test('opaque replay snapshot events are dropped even if session recording is later enabled externally', () => {
  const h = api()
  assert.equal(h.photoTelemetryBeforeSend({ event: '$snapshot', properties: { compressed: Buffer.from(signed).toString('base64') } }), null)
  assert.equal(h.photoTelemetryBeforeSend({ event: '$recording_snapshot', properties: {} }), null)
})

for (const file of ['sentry.client.config.ts', 'sentry.server.config.ts', 'sentry.edge.config.ts']) test(file + ' sanitizes errors, transactions, child spans and breadcrumbs, without R2 trace propagation', () => {
  let options
  compile(file, { '@sentry/nextjs': { init(value) { options = value } }, '@/lib/sentry-privacy': compile('lib/sentry-privacy.ts', {'./photo-telemetry': api()}) }, { NODE_ENV: 'production', NEXT_PUBLIC_SENTRY_DSN: 'synthetic-dsn' })
  assert.equal(options.debug, false)
  assert.equal(options.sendDefaultPii, false)
  assert.equal(options.tracePropagationTargets.length, 0)
  for (const hook of ['beforeSend', 'beforeSendTransaction', 'beforeSendSpan', 'beforeBreadcrumb']) {
    const source = { message: 'failure ' + signed, request: { url: '/api/photos/delivery', data: { url: signed } }, data: { 'http.url': signed }, extra: { source: 'pool', cost: 15 } }
    const safe = options[hook](source)
    if(safe) assertNoAccess(safe)
    if (hook==='beforeSend'||hook==='beforeSendTransaction') assert.equal(safe.extra.cost, 15)
    if (hook==='beforeSend'||hook==='beforeSendTransaction') assert.equal(safe.extra.source, 'pool')
    assert.equal(source.data['http.url'], signed)
  }
  if (file.includes('client')) {
    assert.equal(options.replaysOnErrorSampleRate, 0)
    assert.equal(options.replaysSessionSampleRate, 0)
  }
})

function posthogFixture() {
  let config, stopped = 0, reset = 0
  const outgoing = [], incoming = [], identities = []
  const sdk = {
    init(_key, options) { config = options; options.loaded(sdk) },
    stopSessionRecording() { stopped++ },
    debug() { assert.fail('SDK debug must remain off') },
    capture(event, properties = {}) {
      incoming.push({ event, properties })
      const safe = config.before_send({ event, properties: { ...properties, network: { response: { url: signed } } } })
      if (safe) outgoing.push(safe)
    },
    identify(id, properties) { identities.push({ id, properties }) },
    reset() { reset++ },
  }
  const h = compile('lib/posthog.ts', { 'posthog-js': sdk, './photo-telemetry': api() }, { NEXT_PUBLIC_POSTHOG_KEY: 'synthetic-key', NEXT_PUBLIC_POSTHOG_HOST: 'https://analytics.invalid', NODE_ENV: 'development' }, { window: { localStorage: {getItem:()=> 'enabled'} } })
  h.initPostHog()
  return { h, sdk, config, outgoing, incoming, identities, stopped: () => stopped, reset: () => reset }
}

test('PostHog uses explicit anonymous events, but blocks local replay/network/body/header capture', () => {
  const p = posthogFixture(), c = p.config
  assert.equal(c.autocapture, false)
  assert.equal(c.mask_all_text, true)
  assert.equal(c.mask_all_element_attributes, true)
  assert.equal(c.capture_pageleave, false)
  assert.equal(c.advanced_disable_flags, true)
  assert.equal(c.disable_web_experiments, undefined)
  assert.equal(c.disable_external_dependency_loading, true)
  assert.equal(c.disable_session_recording, true)
  assert.equal(c.capture_performance, false)
  assert.equal(c.enable_recording_console_log, false)
  assert.equal(c.debug, false)
  assert.equal(c.tracing_headers.length, 0)
  assert.equal(c.session_recording.recordBody, false)
  assert.equal(c.session_recording.recordHeaders, false)
  assert.equal(c.session_recording.maskCapturedNetworkRequestFn({ url: signed, body: signed }), null)
  assert.equal(c.session_recording.maskNetworkRequestFn({ url: '/api/photos/delivery', responseBody: signed }), null)
  assert.equal(p.stopped(), 1)
  assert.equal(c.before_send({ event: '$snapshot', properties: { payload: signed } }), null)
})

test('manual PostHog Analytics events remain available and are sanitized before SDK logging/serialization', () => {
  const p = posthogFixture()
  p.h.Analytics.imageGenerated({ character_id: 7, source: 'generated', image_index: 2, cost: 15, free: false, level: 2, unexpected_url: signed, event_id:'image:12' })
  p.h.Analytics.vipPurchased({ plan: 'week', method: 'stars', price_usd: 1, stars: 100, event_id:'vip:11111111-1111-4111-8111-111111111111' })
  p.h.capturePageView()
  assert.equal(p.outgoing.length, 3)
  for (const event of [...p.incoming, ...p.outgoing]) assertNoAccess(event)
  assert.equal(p.outgoing[0].event, 'image_generated')
  assert.equal(p.outgoing[0].properties.cost, 15)
  assert.equal(p.outgoing[0].properties.free, false)
  assert.equal(p.outgoing[1].event, 'vip_purchased')
  p.h.identifyUser('123', { language: 'es', photo: signed })
  assertNoAccess(p.identities)
  assert.equal(p.identities.length, 0)
  p.h.resetUser()
  assert.equal(p.reset(), 1)
})

test('array proxy property getters are not invoked and oversized bags are dropped as a whole', () => {
  const h = api(); let reads = 0
  const array = new Proxy([], { get() { reads++; throw Error(signed) } })
  assert.equal(JSON.stringify(h.sanitizePhotoTelemetry(array)), '[]')
  assert.equal(reads, 0)
  const bag = Object.fromEntries(Array.from({ length: 7000 }, (_, i) => ['key' + i, signed]))
  assert.equal(h.sanitizePhotoTelemetry(bag), h.PRIVATE_PHOTO_TELEMETRY_REDACTED)
})

for(const text of ['https://app.invalid/health?x-admin-secret=SYNTHETICADMIN','https://app.invalid/#tgWebAppData=user%3DSYNTHETICUSER%26hash%3DSYNTHETICHASH','tma SYNTHETICINITDATA','Bearer SYNTHETICPROVIDER','https://api.telegram.org/bot12345:SYNTHETICBOT/sendMessage'])test('BL12 telemetry removes bearer material: '+text.split(':')[0],()=>{const h=api();assert.equal(h.sanitizePhotoTelemetry({message:text}).message,h.PRIVATE_PHOTO_TELEMETRY_REDACTED)})
test('BL12 telemetry drops credential aliases while preserving commercial counters',()=>{const safe=api().sanitizePhotoTelemetry({event:'purchase',cost:15,source:'pool',API_KEY:'SYNTHETIC',token:'SYNTHETIC',initData:'SYNTHETIC',tgWebAppData:'SYNTHETIC','x-admin-secret':'SYNTHETIC','x-telegram-bot-api-secret-token':'SYNTHETIC'});assert.equal(safe.cost,15);assert.equal(safe.source,'pool');assert(!JSON.stringify(safe).includes('SYNTHETIC'))})

test('BL12 credential URL redaction also applies after repeated URI/base64 decoding',()=>{const h=api();const original='https://app.invalid/?x-admin-secret=SYNTHETICADMIN';let value=original;for(let i=0;i<6;i++){assert.equal(h.sanitizePhotoTelemetry({message:value}).message,h.PRIVATE_PHOTO_TELEMETRY_REDACTED);value=encodeURIComponent(value)}assert.equal(h.sanitizePhotoTelemetry({message:Buffer.from(original).toString('base64')}).message,h.PRIVATE_PHOTO_TELEMETRY_REDACTED)})
