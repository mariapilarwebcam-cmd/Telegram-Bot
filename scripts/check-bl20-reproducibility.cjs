'use strict'
// Read-only, closed-source inventory. Never stages, downloads or copies a worktree.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const cp = require('node:child_process')
const {isBuiltin} = require('node:module')
const {sensitiveTracked}=require('./backup-safety.cjs')
const ROOT = path.resolve(__dirname, '..')
const FILES = Object.freeze([
  '.gitignore', '.vercelignore',
  'docs/bl20-backup-recovery.md', 'docs/bl20-operational-recovery.md',
  'docs/bl20-operational-runbook.md',
  'scripts/backup-validation.cjs', 'scripts/backup-manifest.cjs',
  'scripts/backup-safety.cjs', 'scripts/backup-preflight.cjs',
  'scripts/backup-capture.cjs', 'scripts/backup-media-references.cjs',
  'scripts/backup-recovery-rehearsal.cjs', 'scripts/backup-catalog.cjs',
  'scripts/check-bl20-reproducibility.cjs',
  'tests/bl20-backup-validation.test.cjs', 'tests/bl20-backup-safety.test.cjs',
  'tests/bl20-media-references.test.cjs', 'tests/bl20-operational-recovery.test.cjs',
  'tests/bl20-catalog.test.cjs', 'tests/bl20-reproducibility.test.cjs',
  'tests/helpers/bl20-backup-fixture.cjs', 'tests/helpers/bl20-operational-fixture.cjs',
  'tests/helpers/bl20-catalog-worker.cjs',
  'tests/fixtures/outfit-legacy-schema.sql', 'tests/fixtures/bl17-reference-schema.sql',
  'migrations/001_vip_payment_records.sql',
  'migrations/002_gem_purchase_records.sql',
  'migrations/003_referral_commission_uniqueness.sql',
  'migrations/004_gem_purchase_commission_decision.sql',
  'migrations/005_gem_purchase_commission_referrer.sql',
  'migrations/006_referral_commission_notifications.sql',
  'migrations/007_inventory_gift_ledger.sql',
  'migrations/008_inventory_consumption_reservations.sql',
  'migrations/009_inventory_operation_results.sql',
  'migrations/009_stars_payment_inbox.sql',
  'migrations/010_stars_invoice_snapshots.sql',
  'migrations/011_stars_admin_review.sql',
  'migrations/012_audio_operation_details.sql',
  'migrations/013_image_generation_operation_link.sql',
  'migrations/013_photo_catalog_rights.sql',
  'migrations/014_commercial_events_preferences.sql',
  'migrations/015_commercial_opportunities.sql',
  'migrations/016_fresh_commercial_pool.sql',
  'migrations/017_crypto_invoice_snapshots.sql',
  'migrations/018_chat_operations.sql',
  'migrations/019_crypto_recovery_operations.sql',
  'migrations/020_multimedia_operation_details.sql',
  'migrations/021_multimedia_contract_compatibility.sql',
  'migrations/022_multimedia_existing_artifacts.sql',
  'migrations/023_gacha_spin_operations.sql',
  'migrations/024_gift_photo_operation_details.sql',
  'migrations/025_content_feedback_idempotency.sql',
  'migrations/026_maintenance_proactivity.sql',
  'migrations/027_telegram_support_delivery.sql',
  'migrations/028_frontend_operation_contracts.sql',
])
function safeFile(root, relative) {
  if (!FILES.includes(relative)) throw Error('bl20_source_not_allowed')
  const resolved = path.resolve(root, relative)
  const rel = path.relative(root, resolved)
  if (!rel || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw Error('bl20_source_invalid')
  let current = path.parse(resolved).root
  for (const part of resolved.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part)
    if (fs.lstatSync(current).isSymbolicLink()) throw Error('bl20_source_link_forbidden')
  }
  if (!fs.statSync(resolved).isFile()) throw Error('bl20_source_invalid')
  return resolved
}
// Conservative lexer for reviewed CJS: no quoted test programs or comments.
function requireCalls(source){
 const calls=[];let i=0,previous=''
 function white(){while(i<source.length){if(/\s/.test(source[i])){i++;continue}if(source.slice(i,i+2)==='//'){const end=source.indexOf('\n',i);i=end<0?source.length:end;continue}if(source.slice(i,i+2)==='/*'){const end=source.indexOf('*/',i+2);i=end<0?source.length:end+2;continue}break}}
 function quoted(){const quote=source.charCodeAt(i++);let value='';while(i<source.length){const c=source.charCodeAt(i++);if(c===quote)return {value,template:quote===96};if(c===92){if(i>=source.length)break;const escaped=source.charCodeAt(i++);value+=escaped===quote||escaped===92?String.fromCharCode(escaped):'!unsupported-escape!'}else value+=String.fromCharCode(c)}return null}
 while(i<source.length){white();if(i>=source.length)break;const c=source[i],code=source.charCodeAt(i)
  if([39,34,96].includes(code)){const text=quoted();if(!text)calls.push(null);else if(text.template&&text.value.includes(String.fromCharCode(36)+'{')&&/\brequire\b/.test(text.value))calls.push(null);previous='literal';continue}
  if(c==='/'&&(!previous||['=','(',',','[',':','!','?','{',';','return','=>'].includes(previous))){i++;let bracket=false;while(i<source.length){const q=source[i++];if(q===String.fromCharCode(92)){i++;continue}if(q==='[')bracket=true;if(q===']')bracket=false;if(q==='/'&&!bracket)break}while(i<source.length&&/[a-z]/i.test(source[i]))i++;previous='literal';continue}
  if(/[A-Za-z_$]/.test(c)){let word='';while(i<source.length&&/[A-Za-z0-9_$]/.test(source[i]))word+=source[i++];if(word==='require'){white();if(source[i]==='('){i++;white();if(![39,34].includes(source.charCodeAt(i))){calls.push(null);previous='require';continue}const text=quoted();white();if(!text||text.value.includes('!unsupported-escape!')||source[i]!==')')calls.push(null);else {calls.push(text.value);i++}}}previous=word;continue}
  previous=c;i++
 }
 return calls
}
function inventory(root = ROOT) {
  if (typeof root !== 'string' || !path.isAbsolute(root) || root.startsWith('\\\\') || root.startsWith('//')) throw Error('bl20_root_invalid')
  const files = [], missing = [], invalid = [], dependencyErrors = []
  const normalizedRoot = path.resolve(root)
  const trackedResult = cp.spawnSync('git', ['ls-files', '-z'], {
    cwd: normalizedRoot, encoding: 'utf8', timeout: 10000,
    env: {...process.env, GIT_OPTIONAL_LOCKS: '0'},
  })
  const tracked = new Set(trackedResult.status === 0 ? trackedResult.stdout.split('\0').filter(Boolean) : [])
  const headResult=cp.spawnSync('git',['ls-tree','-r','-z','HEAD','--',...FILES],{cwd:normalizedRoot,encoding:'utf8',timeout:10000,env:{...process.env,GIT_OPTIONAL_LOCKS:'0'}})
  const head=new Map((headResult.status===0?headResult.stdout.split('\0'):[]).filter(Boolean).map(line=>{const [meta,name]=line.split('\t');return [name,meta.split(' ')[2]]}))
  const blobHash=bytes=>crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')

  for (const relative of FILES) {
    let file
    try { file = safeFile(normalizedRoot, relative) }
    catch (error) {
      if (error.code === 'ENOENT') missing.push(relative)
      else invalid.push(relative)
      continue
    }
    const bytes = fs.readFileSync(file)
    files.push({path: relative, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), tracked: tracked.has(relative), committedContentMatch:head.has(relative)&&(blobHash(bytes)===head.get(relative)||blobHash(Buffer.from(bytes.toString('utf8').replaceAll('\r\n','\n')))===head.get(relative))})
    if (!relative.endsWith('.cjs')) continue
    // The modules in this closed bundle use literal local/builtin requires only.
    // Dynamic filesystem resources are explicitly enumerated above, not discovered.
    for (const request of requireCalls(bytes.toString('utf8'))) {
      if(request===null){dependencyErrors.push({file:relative,code:'dynamic_dependency'});continue}
      if (isBuiltin(request)) continue
      if (!request.startsWith('.')) { dependencyErrors.push({file: relative, code: 'non_builtin_dependency'}); continue }
      const required = path.posix.normalize(path.posix.join(path.posix.dirname(relative), request))
      if (!FILES.includes(required)) dependencyErrors.push({file: relative, code: 'source_outside_allowlist'})
    }
  }
  const completeSourceClosure = missing.length === 0 && invalid.length === 0 && dependencyErrors.length === 0
  return {
    version: 1, files, missing, invalid, dependencyErrors,
    sensitiveTrackedNames:[...new Set([...sensitiveTracked([...tracked]),...[...tracked].filter(file=>file.endsWith('.bl20catalog'))])],
    completeSourceClosure,
    versionedClosure: completeSourceClosure && files.every(file => file.tracked && file.committedContentMatch),
    migrationCount: FILES.filter(file => file.startsWith('migrations/')).length,
    scope: 'local-source-bundle-not-production-certification',
  }
}
module.exports = {ROOT, FILES, inventory}
if (require.main === module) {
  try {
    if (process.argv.length !== 3 || process.argv[2] !== '--check') throw Error('bl20_usage_invalid')
    const result = inventory()
    console.log(JSON.stringify({fileCount: result.files.length, migrationCount: result.migrationCount,
      completeSourceClosure: result.completeSourceClosure, versionedClosure: result.versionedClosure,
      missingCount: result.missing.length, invalidCount: result.invalid.length,
      dependencyErrorCount: result.dependencyErrors.length, sensitiveTrackedCount:result.sensitiveTrackedNames.length}))
    process.exitCode = result.completeSourceClosure && result.sensitiveTrackedNames.length===0 ? 0 : 1
  } catch { console.error('bl20_reproducibility_failed'); process.exitCode = 1 }
}
