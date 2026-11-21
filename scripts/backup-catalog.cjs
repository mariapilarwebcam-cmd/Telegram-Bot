'use strict'
// Local-only encrypted recovery metadata. The caller supplies an in-memory key;
// this module never loads credentials, reads .env or invokes external providers.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const {noLinks, existingFile, inside, destination, writeNew} = require('./backup-safety.cjs')
const {sha, multimedia} = require('./backup-validation.cjs')
const manifests = require('./backup-manifest.cjs')
const AAD = Buffer.from('TabooRealm/BL20/catalog/v1', 'utf8')
const MAX_PLAINTEXT = 4 * 1024 * 1024
const MAX_ENVELOPE = 6 * 1024 * 1024
function invalid() { throw Error('backup_catalog_invalid') }
function exact(value, keys) {
 if (!value || typeof value !== 'object' || Array.isArray(value) ||
     Object.keys(value).sort().join(',') !== keys.slice().sort().join(',')) invalid()
}
function keyCopy(key) {
 if (!Buffer.isBuffer(key) || key.length !== 32) invalid()
 return Buffer.from(key)
}
function rootPath(value) {
 const root = noLinks(value)
 if (!fs.statSync(root).isDirectory()) invalid()
 // Reuse the existing outside-repository/deployment policy without creating a file.
 destination(path.join(root, 'scope-' + crypto.randomUUID() + '.check'), {allowedRoot:root})
 return root
}
function localName(value, extension) {
 if (typeof value !== 'string' || value.length > 255 ||
     !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(value) ||
     value === '.' || value === '..' || path.extname(value) !== extension) invalid()
 return value
}
function relativeFile(file, root, extension) {
 const checked = existingFile(file, [extension])
 if (!inside(root, checked) || path.dirname(checked) !== root) invalid()
 return localName(path.basename(checked), extension)
}
function completeManifest(manifest) {
 manifests.validate(manifest)
 if (manifest.version !== 2 || manifest.operation.mode !== 'local_simulation' ||
     manifest.operation.consistency !== 'verified' || manifest.operation.coverage !== 'verified' ||
     manifest.operation.reasonCodes.length || manifest.media.missing || manifest.media.altered) invalid()
}
function validatePayload(payload) {
 exact(payload, ['version','manifest','databaseFile','objects'])
 if (payload.version !== 1) invalid()
 completeManifest(payload.manifest)
 localName(payload.databaseFile, '.db')
 if (!Array.isArray(payload.objects) || payload.objects.length > 1000) invalid()
 const names = new Set()
 for (const object of payload.objects) {
  exact(object, ['key','file','bytes','sha256'])
  localName(object.file, '.blob')
  if (names.has(object.file)) invalid()
  names.add(object.file)
 }
 const objects = payload.objects.map(({key,bytes,sha256}) => ({key,bytes,sha256}))
 const media = multimedia([], objects)
 if (media.inventorySha256 !== payload.manifest.media.inventorySha256 ||
     media.objectCount !== payload.manifest.media.objectCount) invalid()
 return payload
}
function checkedCapture(payload, root) {
 validatePayload(payload)
 const databasePath = path.join(root, payload.databaseFile)
 if (relativeFile(databasePath, root, '.db') !== payload.databaseFile ||
     manifests.verify(databasePath, payload.manifest) !== 'identical') invalid()
 let total = 0
 const objects = payload.objects.map(object => {
  const file = path.join(root, object.file)
  relativeFile(file, root, '.blob')
  const size = fs.statSync(file).size
  if (!Number.isSafeInteger(object.bytes) || object.bytes < 0 ||
      size !== object.bytes || size > 32 * 1024 * 1024) invalid()
  total += size
  if (total > 256 * 1024 * 1024) invalid()
  const bytes = fs.readFileSync(file)
  if (bytes.length !== object.bytes || sha(bytes) !== object.sha256) invalid()
  return {key:object.key,bytes:object.bytes,sha256:object.sha256,file}
 })
 return {status:'complete',manifest:payload.manifest,databasePath,objects,reasonCodes:[]}
}
function saveCatalog({capture,file,allowedRoot,artifactRoot,key}) {
 let secret, plaintext
 try {
  secret = keyCopy(key)
  if (typeof file !== 'string' || /^(?:\.env(?:\.|$)|credentials?(?:\.|$)|secrets?(?:\.|$))/i.test(path.basename(file))) invalid()
  const root = rootPath(artifactRoot)
  if (capture?.status !== 'complete') invalid()
  completeManifest(capture.manifest)
  if (!Array.isArray(capture.objects) || capture.objects.length > 1000 ||
      (capture.reasonCodes && (!Array.isArray(capture.reasonCodes) || capture.reasonCodes.length))) invalid()
  const payload = {version:1,manifest:capture.manifest,
   databaseFile:relativeFile(capture.databasePath,root,'.db'),
   objects:capture.objects.map(object => ({key:object.key,
    file:relativeFile(object.file,root,'.blob'),bytes:object.bytes,sha256:object.sha256}))}
  checkedCapture(payload, root)
  plaintext = Buffer.from(JSON.stringify(payload), 'utf8')
  if (plaintext.length > MAX_PLAINTEXT || path.extname(file) !== '.bl20catalog') invalid()
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', secret, iv)
  cipher.setAAD(AAD)
  const ciphertext = Buffer.concat([cipher.update(plaintext),cipher.final()])
  const envelope = {version:1,algorithm:'aes-256-gcm',iv:iv.toString('base64'),
   tag:cipher.getAuthTag().toString('base64'),ciphertext:ciphertext.toString('base64')}
  writeNew(file,JSON.stringify(envelope)+'\n',{allowedRoot})
  return {version:1,algorithm:'aes-256-gcm',file}
 } catch { invalid() }
 finally { if (secret) secret.fill(0); if (plaintext) plaintext.fill(0) }
}
function base64(value, max, length) {
 if (typeof value !== 'string' || value.length > Math.ceil(max/3)*4 || !value.length) invalid()
 const bytes = Buffer.from(value,'base64')
 if (bytes.toString('base64') !== value || bytes.length > max || (length && bytes.length !== length)) invalid()
 return bytes
}
function loadCatalog({file,allowedRoot,artifactRoot,key,currentReference,referenceConfirmed=false}) {
 let secret, plaintext
 try {
  secret = keyCopy(key)
  if (referenceConfirmed !== true) invalid()
  completeManifest(currentReference)
  const catalogRoot = rootPath(allowedRoot), root = rootPath(artifactRoot)
  const candidate = noLinks(file)
  if (!inside(catalogRoot,candidate) || candidate === catalogRoot) invalid()
  // Apply the same repository/deployment policy to nested catalog directories.
  // These component checks require trusted roots; they do not eliminate TOCTOU.
  rootPath(path.dirname(candidate))
  const checked = existingFile(candidate,['.bl20catalog'])
  if (fs.statSync(checked).size > MAX_ENVELOPE) invalid()
  const envelope = JSON.parse(fs.readFileSync(checked,'utf8'))
  exact(envelope,['version','algorithm','iv','tag','ciphertext'])
  if (envelope.version !== 1 || envelope.algorithm !== 'aes-256-gcm') invalid()
  const iv = base64(envelope.iv,12,12), tag = base64(envelope.tag,16,16)
  const ciphertext = base64(envelope.ciphertext,MAX_PLAINTEXT)
  const decipher = crypto.createDecipheriv('aes-256-gcm',secret,iv)
  decipher.setAAD(AAD); decipher.setAuthTag(tag)
  plaintext = Buffer.concat([decipher.update(ciphertext),decipher.final()])
  if (plaintext.length > MAX_PLAINTEXT) invalid()
  const payload = validatePayload(JSON.parse(plaintext.toString('utf8')))
  if (manifests.assess(payload.manifest,currentReference,{referenceConfirmed}) !== 'matches_confirmed_reference') invalid()
  return checkedCapture(payload,root)
 } catch { invalid() }
 finally { if (secret) secret.fill(0); if (plaintext) plaintext.fill(0) }
}
module.exports = {saveCatalog,loadCatalog}
