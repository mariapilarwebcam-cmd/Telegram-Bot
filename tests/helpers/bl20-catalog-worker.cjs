'use strict'
// Test-only restart boundary. No CLI/env secret: one bounded JSON input on stdin.
const {loadCatalog} = require('../../scripts/backup-catalog.cjs')
const {rehearse} = require('../../scripts/backup-recovery-rehearsal.cjs')
const {inspectDatabase} = require('../../scripts/backup-validation.cjs')
let raw = '', overflow = false
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => {
 if (raw.length + chunk.length > 65536) { overflow = true; raw = ''; return }
 if (!overflow) raw += chunk
})
process.stdin.on('end', async () => {
 let key
 try {
  if (overflow) throw Error('invalid')
  const input = JSON.parse(raw); raw = ''
  key = Buffer.from(input.key,'base64')
  const capture = loadCatalog({file:input.file,allowedRoot:input.allowedRoot,artifactRoot:input.artifactRoot,key,
   currentReference:input.currentReference,referenceConfirmed:true})
  const result = await rehearse({capture,destinationRoot:input.destinationRoot,
   currentReference:input.currentReference,referenceConfirmed:true})
  if (result.status !== 'verified') throw Error('invalid')
  console.log(JSON.stringify({status:result.status,databaseSha256:inspectDatabase(result.databasePath).sha256,
   objectCount:capture.objects.length}))
 } catch { console.error('backup_catalog_worker_failed'); process.exitCode=1 }
 finally { if (key) key.fill(0) }
})
