'use strict'
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript'),base=require('./multimedia-existing-fixture.cjs')
function fixture(t,{seed=false}={}){
 const h=base.fixture(t,{seed});h.native.exec("CREATE TABLE IF NOT EXISTS spend_state(user_id TEXT PRIMARY KEY,gems_spent_24h INTEGER DEFAULT 0,level TEXT,last_updated INTEGER,rest_until INTEGER)")
 const env={MULTIMEDIA_LEGACY_OPERATIONS_ENABLED:'true',IMAGE_LEGACY_OPERATIONS_ENABLED:'true'}
 // Each physical connection closes explicitly. Virtual DB time advances leases
 // without sleeping or bypassing SQL triggers; statements/constraints remain real.
 const {DatabaseSync}=require('node:sqlite'),clock={seconds:0},epoch=()=>BigInt(Math.floor(Date.now()/1000)+clock.seconds)
 h.native.function('unixepoch',epoch)
 const open=()=>{const c=new DatabaseSync(h.file);c.exec('PRAGMA foreign_keys=ON');c.function('unixepoch',epoch);return c}
 const execute=(c,{sql,args=[]})=>{const s=c.prepare(sql);if(s.columns().length)return {rows:s.all(...args),rowsAffected:c.prepare('SELECT changes() n').get().n};const r=s.run(...args);return {rows:[],rowsAffected:r.changes,lastInsertRowid:r.lastInsertRowid}}
 const faults={commits:0,commitAt:0,commitBefore:false,failStart:false,rollback:false};let activeWrites=0
 let tail=Promise.resolve()
 h.db={async execute(input){const c=open();try{return execute(c,input)}finally{c.close()}},async transaction(){
  // SQLiteSync cannot block its own JS thread while another async TX progresses.
  let release;const prior=tail;tail=new Promise(resolve=>release=resolve);await prior
  const c=open();let closed=false;const close=()=>{if(!closed){closed=true;c.close();activeWrites--;release()}}
  activeWrites++;try{c.exec('BEGIN IMMEDIATE')}catch(e){close();throw e}
  return {execute:async input=>{if(faults.failStart&&input.sql.includes('provider_started_at = unixepoch()'))throw Error('synthetic_start_failure');return execute(c,input)},async commit(){const fail=++faults.commits===faults.commitAt;if(fail&&faults.commitBefore)throw Error('synthetic_commit_failure');c.exec('COMMIT');close();if(fail)throw Error('synthetic_lost_commit')},async rollback(){if(faults.rollback)throw Error('synthetic_rollback_failure');if(!closed)try{c.exec('ROLLBACK')}finally{close()}},close}
 }}; const cache={};function read(file){if(cache[file])return cache[file];const exports={};cache[file]=exports;vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(base.root,file),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{exports,process:{env},AbortSignal,Error,console,require(id){if(['./operational-recovery','./operational-recovery-schema'].includes(id))return require('./narrative-memory-harness.cjs').loader({crypto:require('node:crypto')})('lib/'+ id.slice(2)+'.ts');if(id==='node:crypto')return require(id);if(id==='./multimedia-operations')return read('lib/multimedia-operations.ts');if(id==='./inventory-operations')return h.inventory;if(id==='./multimedia-existing-artifacts')return h.api;if(id==='./character-catalog')return require('./character-catalog.cjs');if(id==='./levels')return read('lib/levels.ts');throw Error('Unexpected dependency '+id)}},{filename:file});return exports}
 const core=read('lib/image-operations.ts'),calls={prepare:0,generate:0,store:0,publish:0,admit:0,revalidate:0}
 const deps={db:h.db,ready:()=>true,prepare:async(tx,s)=>{calls.prepare++;return {tagKey:'tag',prompt:'same prompt',level:s.level}},generate:async()=>{calls.generate++;throw Error('provider_outcome_unknown')},store:async()=>{calls.store++;throw Error('unexpected storage')},recover:async()=>{throw Error('not stored')},publish:async()=>{calls.publish++;throw Error('unexpected publish')}}
 deps.admitGenerated=async character=>{
  calls.admit++;const identity=JSON.stringify([character.gender,character.archetype])
  return {assertContext:c=>{if(JSON.stringify([c.gender,c.archetype])!==identity)throw Error('image_provider_snapshot_changed')},
   prepareInvocation:async(plan,signal)=>{calls.revalidate++;return attempt=>deps.generate(plan,attempt,signal)}}
 }
 return {...h,coordinator:core,env,calls,deps,clock,faults,get activeWrites(){return activeWrites}}
}
module.exports={fixture,identity:base.identity}
