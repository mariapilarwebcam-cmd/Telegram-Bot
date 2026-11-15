// Offline cryptographic verification against the actual installed Smithy signer. No credentials or services.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const { createHash, createHmac, timingSafeEqual } = require('node:crypto')
const smithy = require('@smithy/signature-v4')
const source = fs.readFileSync(path.join(__dirname, '../lib/photo-signing.ts'), 'utf8')
function load(globals = {}) {
  const exports = {}
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  } }).outputText, {
    exports, Buffer, URL, Date, console: { log() { assert.fail('no logging') }, error() { assert.fail('no logging') } },
    fetch() { assert.fail('no network') },
    require(name) {
      if (name === 'node:crypto') return require('node:crypto')
      if (name === '@smithy/signature-v4') return smithy
      throw Error('unexpected dependency ' + name)
    }, ...globals,
  })
  return exports
}
const fixture = Object.freeze({
  account: 'a'.repeat(32), access: 'AKIDEXAMPLE',
  secret: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', bucket: 'photos-private',
  key: 'private-photos/v1/original/11111111-1111-4111-8111-111111111111.webp',
})
const time = new Date('2026-11-15T23:59:59.789Z')
const hmac = (key, value) => createHmac('sha256', key).update(value, 'utf8').digest()
const sha256 = value => createHash('sha256').update(value, 'utf8').digest('hex')
const rfc3986 = value => encodeURIComponent(value).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
// Independent AWS SigV4 specification calculation: never calls Smithy signing/canonicalization helpers.
function verify(raw, method = 'GET', at = time.getTime()) {
  const url = new URL(raw), q = url.searchParams
  if (url.protocol !== 'https:' || url.hostname !== fixture.account + '.r2.cloudflarestorage.com' ||
      q.get('X-Amz-Algorithm') !== 'AWS4-HMAC-SHA256' || q.get('X-Amz-Expires') !== '120' ||
      q.get('X-Amz-SignedHeaders') !== 'host' || q.get('x-amz-content-sha256') !== 'UNSIGNED-PAYLOAD') return false
  const longDate = q.get('X-Amz-Date'), match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(longDate || '')
  if (!match) return false
  const start = Date.UTC(...[+match[1], +match[2] - 1, +match[3], +match[4], +match[5], +match[6]])
  if (at < start || at >= start + 120000) return false
  const scope = longDate.slice(0, 8) + '/auto/s3/aws4_request'
  if (q.get('X-Amz-Credential') !== fixture.access + '/' + scope) return false
  const query = [...q.entries()].filter(([name]) => name !== 'X-Amz-Signature')
    .map(([name, value]) => [rfc3986(name), rfc3986(value)])
    .sort(([a, av], [b, bv]) => a < b ? -1 : a > b ? 1 : av < bv ? -1 : av > bv ? 1 : 0)
    .map(([name, value]) => name + '=' + value).join('&')
  const canonical = [method, url.pathname, query, 'host:' + url.host + '\n', 'host', 'UNSIGNED-PAYLOAD'].join('\n')
  const toSign = ['AWS4-HMAC-SHA256', longDate, scope, sha256(canonical)].join('\n')
  const dateKey = hmac('AWS4' + fixture.secret, longDate.slice(0, 8))
  const signingKey = hmac(hmac(hmac(dateKey, 'auto'), 's3'), 'aws4_request')
  const expected = hmac(signingKey, toSign), supplied = Buffer.from(q.get('X-Amz-Signature') || '', 'hex')
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}

test('real Smithy output agrees with independent SigV4 HMAC verification and a fixed 120-second GET', async () => {
  const api = load(), result = await api.presignPrivatePhoto(fixture, time), url = new URL(result.url)
  assert.equal(verify(result.url), true)
  assert.equal(url.pathname, '/' + fixture.bucket + '/' + fixture.key)
  assert.equal(url.searchParams.get('X-Amz-Date'), '20261115T235959Z')
  assert.equal(result.expires_at, Math.floor(time.getTime() / 1000) + 120)
  assert.equal(result.expires_at - Date.UTC(2026, 10, 15, 23, 59, 59) / 1000, 120)
  assert.equal(url.searchParams.get('X-Amz-Expires'), '120')
  assert.equal(JSON.stringify(result).includes(fixture.secret), false)
  assert.deepEqual(Object.keys(result).sort(), ['expires_at', 'url'])
})

test('same key and fake clock are deterministic, including a UTC day boundary', async () => {
  const { presignPrivatePhoto } = load()
  const first = await presignPrivatePhoto(fixture, time), next = await presignPrivatePhoto(fixture, new Date(time))
  assert.equal(first.url, next.url)
  assert.equal(first.expires_at, Date.UTC(2026, 10, 16, 0, 1, 59) / 1000)
})

test('GET signature cannot be reused for another method, object, bucket, expiry or host', async () => {
  const { url } = await load().presignPrivatePhoto(fixture, time)
  assert.equal(verify(url, 'POST'), false)
  assert.equal(verify(url, 'PUT'), false)
  const changedObject = new URL(url); changedObject.pathname = changedObject.pathname.replace('11111111-', '22222222-')
  assert.equal(verify(changedObject), false)
  const changedBucket = new URL(url); changedBucket.pathname = changedBucket.pathname.replace('/photos-private/', '/other-bucket/')
  assert.equal(verify(changedBucket), false)
  const changedExpiry = new URL(url); changedExpiry.searchParams.set('X-Amz-Expires', '121')
  assert.equal(verify(changedExpiry), false)
  const changedHost = new URL(url); changedHost.hostname = 'b'.repeat(32) + '.r2.cloudflarestorage.com'
  assert.equal(verify(changedHost), false)
})

test('URL is valid before its exact deadline and fails at expiration, with no fractional-second extension', async () => {
  const result = await load().presignPrivatePhoto(fixture, time)
  assert.equal(verify(result.url, 'GET', result.expires_at * 1000 - 1), true)
  assert.equal(verify(result.url, 'GET', result.expires_at * 1000), false)
  assert.equal(verify(result.url, 'GET', result.expires_at * 1000 + 1), false)
})

test('preview and original are separately signed internal objects', async () => {
  const api = load(), original = await api.presignPrivatePhoto(fixture, time)
  const preview = await api.presignPrivatePhoto({ ...fixture, key: fixture.key.replace('/original/', '/preview/') }, time)
  assert.equal(verify(preview.url), true)
  assert.notEqual(original.url, preview.url)
  assert.notEqual(new URL(original.url).searchParams.get('X-Amz-Signature'), new URL(preview.url).searchParams.get('X-Amz-Signature'))
})

for (const key of [
  'https://evil.invalid/private.webp', '//evil.invalid/key', '../private.webp',
  fixture.key + '?x=1', fixture.key + '#fragment', fixture.key.replace('/original/', '/original/../preview/'),
  fixture.key.replace('/original/', '/original%2f'), fixture.key.replace('/v1/', '\\v1\\'),
  fixture.key.replace('4111-', '3111-'), fixture.key.replace('8111-', '7111-'), fixture.key.toUpperCase(),
  'orig/11111111-1111-4111-8111-111111111111.webp', fixture.key.replace('.webp', '.jpg'),
]) test('rejects non-canonical or untrusted key: ' + key, async () => {
  await assert.rejects(load().presignPrivatePhoto({ ...fixture, key }, time), /invalid_photo_signing_configuration/)
})

test('host, arbitrary fields, HTTP options and caller TTL cannot be supplied', async () => {
  const api = load()
  for (const override of [
    { account: 'evil.invalid' }, { account: 'a'.repeat(32) + '.evil.invalid' }, { account: 'a'.repeat(32) + '/x' },
    { bucket: '../other' }, { bucket: 'photos-private?ttl=900' }, { bucket: 'a..b' },
    { secret: '' }, { secret: 'fake\nsecret' }, { access: 'ACCESS/auto' },
    { expiresIn: 3600 }, { ttl: 3600 }, { hostname: 'evil.invalid' }, { method: 'PUT' }, { endpoint: 'https://evil.invalid' },
  ]) await assert.rejects(api.presignPrivatePhoto({ ...fixture, ...override }, time), /invalid_photo_signing_configuration/)
  for (const now of [new Date(NaN), {}, { expiresIn: 3600 }, '2026-11-15', null])
    await assert.rejects(api.presignPrivatePhoto(fixture, now), /invalid_photo_signing_time/)
})

test('the signer is rejected in a browser context and never falls back to a client implementation', () => {
  assert.throws(() => load({ window: {} }), /photo_signing_server_only/)
})
