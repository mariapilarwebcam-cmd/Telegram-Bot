'use strict'
// Local synthetic provider only. Never wraps a remote client or production database.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto')
const {createFixture}=require('./bl20-backup-fixture.cjs')
const {inspectDatabase,sha}=require('../../scripts/backup-validation.cjs')
const SOURCE='11111111-1111-4111-8111-111111111111',COMMIT='d0b89b0c538f4b8bb8753e7d6cd7df378e422a50'
function setup(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'bl20-operational-synthetic-')),sourceDir=path.join(root,'source'),destinationRoot=path.join(root,'capture'),recoveryRoot=path.join(root,'recovery')
 for(const d of [sourceDir,destinationRoot,recoveryRoot])fs.mkdirSync(d)
 const base=createFixture(sourceDir),faults={},calls={observe:0,snapshot:0,list:0,get:0,head:0},schema=inspectDatabase(base.file).schemaSha256
 const objects=new Map([...base.objects].map(([key,value])=>[key,Buffer.from(value)])),versions=new Map([...objects.keys()].map(key=>[key,'synthetic-version-1']))
 let revision='synthetic-revision-1'
 const describe=key=>objects.has(key)?{key,bytes:objects.get(key).length,sha256:sha(objects.get(key)),version:versions.get(key)}:null
 const provider={
  kind:'local-simulator',protocol:'bl20-local-simulator-v1',
  async observe(){calls.observe++;if(faults.observeError)throw Error('private external error token=never-log');if(faults.observeTimeout)return new Promise(()=>{});return {sourceId:SOURCE,revision,paused:faults.paused!==false,drained:faults.drained!==false,schemaSha256:schema}},
  async snapshot(){calls.snapshot++;if(faults.snapshotError)throw Error('private snapshot unavailable');if(faults.revisionAfterSnapshot)revision='synthetic-revision-2';const bytes=fs.readFileSync(base.file);return faults.truncated?bytes.subarray(0,Math.floor(bytes.length/2)):bytes},
  async listObjects(cursor){calls.list++;if(faults.listError)throw Error('private list error');if(faults.cycle)return {objects:[],nextCursor:'same-cursor'};const keys=[...objects.keys()].sort(),offset=cursor==null?0:Number(cursor),pageSize=faults.pageSize||1,items=keys.slice(offset,offset+pageSize).map(describe),next=offset+pageSize;return {objects:items,nextCursor:next<keys.length?String(next):null}},
  async getObject(key,version){calls.get++;if(faults.getTimeout)return new Promise(()=>{});if(faults.getError)throw Error('private content token=never-log');if(!objects.has(key))throw Error('object unavailable');const original=Buffer.from(objects.get(key));if(faults.mutateDuringGet){faults.mutateDuringGet=false;objects.set(key,Buffer.from('changed synthetic bytes'));versions.set(key,'synthetic-version-2')}return faults.wrongBytes?Buffer.from('wrong synthetic bytes'):original},
  async headObject(key){calls.head++;const value=describe(key);if(!value)return null;return faults.headMismatch?{...value,version:'synthetic-version-other'}:value}
 }
 t.after(()=>{if(!path.basename(root).startsWith('bl20-operational-synthetic-'))throw Error('unsafe fixture cleanup');fs.rmSync(root,{recursive:true,force:true})})
 const coverage={complete:true,references:base.inventory.map(x=>({key:x.key,bytes:x.size,sha256:x.sha256}))}
 const options={provider,destinationRoot,sourceId:SOURCE,commit:COMMIT,expectedSchemaSha256:schema,coverage}
 return {...base,root,sourceDir,destinationRoot,recoveryRoot,provider,faults,calls,objects,versions,coverage,options,sourceId:SOURCE,commit:COMMIT,expectedSchemaSha256:schema,setRevision:value=>{revision=value},hash:sha}
}
module.exports={setup,SOURCE,COMMIT}
