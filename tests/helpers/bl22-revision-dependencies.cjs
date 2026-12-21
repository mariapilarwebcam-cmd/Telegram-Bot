'use strict'
// Test-only revision isolation. No installation, network, provider or economic authority.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process'),Module=require('node:module'),assert=require('node:assert/strict')
const PREVIOUS='84913b88fda6a70dca091504565a91e2a432a553',root=path.resolve(__dirname,'../..')
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),canonical=b=>sha(b.toString('utf8').replace(/\r\n/g,'\n'))
const instances=new Map(),registered=new Map(),seen=new Map()
let installed=false,manifestCache
const inside=(base,file)=>{const rel=path.relative(base,file);return rel===''||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel))}
function checkFile(entry,file){
 const real=fs.realpathSync(file),key=path.relative(entry.root,real).replaceAll('\\','/')
 assert(inside(path.join(entry.root,'node_modules'),real),'bl22_dependency_root_escape')
 assert(Object.hasOwn(entry.files,key),'bl22_dependency_file_unattested')
 const actual=sha(fs.readFileSync(real));assert.equal(actual,entry.files[key],'bl22_dependency_bytes_changed')
 seen.set(real,{entry,hash:actual});return real
}
function installGuard(){
 if(installed)return;installed=true
 const original=Module._resolveFilename
 Module._resolveFilename=function(id,parent,...rest){
  const result=Reflect.apply(original,this,[id,parent,...rest])
  if(!Module.isBuiltin(id)&&parent?.filename){for(const entry of registered.values())if(inside(entry.root,parent.filename)){
   if(!seen.has(result))checkFile(entry,result)
   else assert.equal(seen.get(result).entry.root,entry.root,'bl22_dependency_cross_revision')
   break
  }}
  return result
 }
}
function sharedLockGuard(){for(const file of ['package.json','package-lock.json'])assert.equal(sha(fs.readFileSync(path.join(root,file))),sha(cp.execFileSync('git',['show',PREVIOUS+':'+file],{cwd:root,env:{...process.env,GIT_OPTIONAL_LOCKS:'0'}})),'bl22_shared_dependencies_require_identical_descriptors')}
function manifest(){
 const file=process.env.BL22_DEPENDENCY_ATTESTATION,expected=process.env.BL22_DEPENDENCY_ATTESTATION_SHA256
 assert(file&&/^[a-f0-9]{64}$/.test(expected??''),'bl22_dependency_attestation_required')
 const bytes=fs.readFileSync(file);assert.equal(sha(bytes),expected,'bl22_dependency_attestation_changed')
 if(manifestCache?.hash===expected)return manifestCache.value
 const value=JSON.parse(bytes);assert.equal(value.version,1);manifestCache={hash:expected,value};return value
}
function forRevision(revision){
 const key=revision??'working';assert(['working',PREVIOUS].includes(key),'bl22_dependency_revision_invalid')
 if(!process.env.BL22_DEPENDENCY_ATTESTATION){if(key!== 'working')sharedLockGuard();return {require,verify(){}}}
 const data=manifest(),entry=data.roots[key];assert(entry&&path.isAbsolute(entry.root),'bl22_dependency_revision_missing')
 for(const file of ['package.json','package-lock.json']){
  const source=key==='working'?fs.readFileSync(path.join(root,file)):cp.execFileSync('git',['show',key+':'+file],{cwd:root,env:{...process.env,GIT_OPTIONAL_LOCKS:'0'},maxBuffer:16*1024*1024})
  assert.equal(canonical(source),entry.source[file],'bl22_source_descriptor_changed')
  assert.equal(canonical(fs.readFileSync(path.join(entry.root,file))),entry.source[file],'bl22_installed_descriptor_changed')
 }
 if(instances.has(key))return instances.get(key)
 entry.root=fs.realpathSync(entry.root);registered.set(key,entry);installGuard()
 const local=Module.createRequire(path.join(entry.root,'package.json'))
 function load(id){
  if(Module.isBuiltin(id))return local(id)
  const resolved=local.resolve(id);checkFile(entry,resolved);const value=local(id)
  const visited=new Set();function walk(m){if(!m||visited.has(m.id))return;visited.add(m.id);checkFile(entry,m.filename);for(const child of m.children)walk(child)}
  walk(require.cache[resolved]);return value
 }
 const api={require:load,verify(){for(const [file,record]of seen)if(record.entry===entry)assert.equal(sha(fs.readFileSync(file)),record.hash,'bl22_loaded_dependency_changed')}}
 instances.set(key,api);return api
}
function assertVersionIsolation(){
 if(!process.env.BL22_DEPENDENCY_ATTESTATION){sharedLockGuard();return}
 const data=manifest();assert.notEqual(fs.realpathSync(data.roots.working.root),fs.realpathSync(data.roots[PREVIOUS].root),'bl22_distinct_dependency_roots_required')
 forRevision();forRevision(PREVIOUS)
}
module.exports={forRevision,assertVersionIsolation}
