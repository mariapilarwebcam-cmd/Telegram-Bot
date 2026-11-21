'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const cp = require('node:child_process')
const crypto = require('node:crypto')
const {ROOT, FILES, inventory} = require('../scripts/check-bl20-reproducibility.cjs')
function sandbox(t, omit = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bl20-source-bundle-'))
  t.after(() => {
    if (path.dirname(dir) !== path.resolve(os.tmpdir()) || !path.basename(dir).startsWith('bl20-source-bundle-')) throw Error('unsafe test cleanup')
    fs.rmSync(dir, {recursive: true, force: true})
  })
  for (const file of FILES) {
    if (omit.includes(file)) continue
    const to = path.join(dir, file)
    fs.mkdirSync(path.dirname(to), {recursive: true})
    fs.copyFileSync(path.join(ROOT, file), to, fs.constants.COPYFILE_EXCL)
  }
  return dir
}
function environment(temp) {
  const env = {}
  for (const key of ['PATH','Path','SystemRoot','SYSTEMROOT','windir','WINDIR','ComSpec','COMSPEC','PATHEXT','PROCESSOR_ARCHITECTURE']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  return {...env, TEMP: temp, TMP: temp, GIT_OPTIONAL_LOCKS: '0'}
}
test('closed BL20 source list contains every dependency and all 30 versioned SQL files through 028', () => {
  const result = inventory()
  assert.equal(new Set(FILES).size, FILES.length)
  assert.equal(result.completeSourceClosure, true, JSON.stringify({missing: result.missing, invalid: result.invalid, dependencies: result.dependencyErrors}))
  assert.equal(result.migrationCount, 30)
  for (const duplicate of ['009_inventory_operation_results.sql','009_stars_payment_inbox.sql','013_image_generation_operation_link.sql','013_photo_catalog_rights.sql']) assert(FILES.includes('migrations/' + duplicate))
  assert.equal(result.versionedClosure, result.files.every(file => file.tracked && file.committedContentMatch))
  for (const file of FILES) assert(!/(^|\/)(?:node_modules|\.git|\.next|\.local-test-tmp|\.public-assets-recovery-[^/]+)(?:\/|$)|(^|\/)\.env(?:\.|$)|\.(?:db|sqlite|sqlite3|pem|key)$/i.test(file))
})
test('only the explicit allowlist is copied; an isolated subprocess imports tools without environment files or node_modules', t => {
  const dir = sandbox(t), report = inventory(dir), expected = inventory()
  assert.equal(report.completeSourceClosure, true)
  assert.equal(report.versionedClosure, false)
  assert.deepEqual(report.files.map(({path,sha256}) => ({path,sha256})), expected.files.map(({path,sha256}) => ({path,sha256})))
  for (const forbidden of ['.git','.env','.env.local','node_modules','public','.local-test-tmp']) assert(!fs.existsSync(path.join(dir,forbidden)))
  const scripts = FILES.filter(file => file.startsWith('scripts/') && file.endsWith('.cjs'))
  const body = `const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');const read=fs.readFileSync;fs.readFileSync=function(file,...rest){if(typeof file==='string'&&/^(?:\\.env(?:\\.|$)|credentials?(?:\\.|$)|secrets?(?:\\.|$))/i.test(path.basename(file)))throw Error('environment read forbidden');return read.call(this,file,...rest)};const load=Module._load;Module._load=function(id,...rest){if(/^(?:node:)?(?:http|https|net|tls|dns)$/.test(id)||id==='dotenv')throw Error('external module forbidden');return load.call(this,id,...rest)};for(const file of JSON.parse(process.argv[1]))require(path.resolve(file));console.log('ISOLATED_IMPORTS_OK');`
  const child = cp.spawnSync(process.execPath, ['-e', body, JSON.stringify(scripts)], {cwd:dir, env:environment(dir), encoding:'utf8', timeout:30000})
  assert.equal(child.status, 0, child.stderr)
  assert.equal(child.stdout.trim(), 'ISOLATED_IMPORTS_OK')
  for (const file of scripts) assert.equal(fs.readFileSync(path.join(dir,file)).equals(fs.readFileSync(path.join(ROOT,file))), true)
})
test('missing helper, unlisted dependency or altered source cannot silently pass source inventory', t => {
  const missing = 'tests/helpers/bl20-backup-fixture.cjs', dir = sandbox(t,[missing])
  let result = inventory(dir)
  assert.equal(result.completeSourceClosure, false)
  assert(result.missing.includes(missing))
  const file = 'scripts/backup-preflight.cjs', before = result.files.find(x => x.path===file).sha256
  fs.appendFileSync(path.join(dir,file), "\nrequire('unapproved-external-provider');\n")
  result = inventory(dir)
  assert.equal(result.completeSourceClosure, false)
  assert(result.dependencyErrors.some(x => x.file===file && x.code==='non_builtin_dependency'))
  assert.notEqual(result.files.find(x => x.path===file).sha256,before)
  fs.appendFileSync(path.join(dir,file), '\nconst dynamicName = process.argv[2]; require(dynamicName);\n')
  assert(inventory(dir).dependencyErrors.some(x=>x.file===file&&x.code==='dynamic_dependency'))
})
test('source symlink or junction cannot substitute an allowlisted file', t => {
  const file='scripts/backup-preflight.cjs', dir=sandbox(t,[file]), target=path.join(dir,'other')
  fs.mkdirSync(target)
  fs.copyFileSync(path.join(ROOT,file),path.join(target,'backup-preflight.cjs'))
  const link=path.join(dir,'linked-scripts')
  fs.symlinkSync(target,link,process.platform==='win32'?'junction':'dir')
  const result=inventory(path.join(link,'..','linked-scripts'))
  assert.equal(result.completeSourceClosure,false)
  assert(result.invalid.length>0)
})
test('source list corresponds to data-free fixtures; synthetic reconstruction executes in isolated copy', t => {
  const dir=sandbox(t), fixtureDir=path.join(dir,'synthetic-fixture')
  fs.mkdirSync(fixtureDir)
  const body="const {createFixture}=require('./tests/helpers/bl20-backup-fixture.cjs'),{inspectDatabase}=require('./scripts/backup-validation.cjs');const h=createFixture(process.argv[1]);const d=inspectDatabase(h.file);if(h.applied.length!==30||d.integrity!=='ok'||d.foreignKeyViolations!==0)process.exit(2);console.log(JSON.stringify({migrations:h.applied.length,integrity:d.integrity,synthetic:true}));"
  const child=cp.spawnSync(process.execPath,['-e',body,fixtureDir],{cwd:dir,env:environment(dir),encoding:'utf8',timeout:60000})
  assert.equal(child.status,0,child.stderr)
  assert.deepEqual(JSON.parse(child.stdout),{migrations:30,integrity:'ok',synthetic:true})
})
test('tracked path with local bytes different from HEAD cannot count as committed source closure',t=>{
 const dir=sandbox(t),file='.gitignore';fs.appendFileSync(path.join(dir,file),'\n# synthetic uncommitted alteration\n')
 const previous={GIT_DIR:process.env.GIT_DIR,GIT_WORK_TREE:process.env.GIT_WORK_TREE}
 try{
  process.env.GIT_DIR=process.env.GIT_DIR||path.join(ROOT,'.git');process.env.GIT_WORK_TREE=dir
  const r=inventory(dir),entry=r.files.find(x=>x.path===file)
  assert.equal(entry.tracked,true);assert.equal(entry.committedContentMatch,false);assert.equal(r.versionedClosure,false)
 }finally{for(const [key,value]of Object.entries(previous)){if(value===undefined)delete process.env[key];else process.env[key]=value}}
})
