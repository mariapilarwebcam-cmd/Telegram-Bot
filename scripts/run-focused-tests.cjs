// Local-only test runner: isolated disposable TEMP, no inherited provider credentials.
'use strict'
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process')
const root=path.resolve(__dirname,'..'),base=path.join(root,'.local-test-tmp')
function safe(p){
 const resolved=path.resolve(p),rel=path.relative(root,resolved)
 if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw Error('Path outside repository')
 let current=path.parse(resolved).root
 for(const part of resolved.slice(current.length).split(path.sep)){
  current=path.join(current,part)
  if(fs.existsSync(current)&&fs.lstatSync(current).isSymbolicLink())throw Error('Symlink/junction rejected: '+current)
 }
 return resolved
}
let dir
try{
 const files=process.argv.slice(2)
 if(!files.length)throw Error('Provide explicit tests/*.test.cjs paths')
 for(const file of files){
  if(!/^tests\/[a-zA-Z0-9_-]+\.test\.cjs$/.test(file)||!fs.statSync(safe(path.join(root,file))).isFile())throw Error('Invalid test path: '+file)
 }
 safe(base);fs.mkdirSync(base,{recursive:true});safe(base)
 dir=fs.mkdtempSync(path.join(base,'run-'));safe(dir)
 const env={TEMP:dir,TMP:dir,NODE_NO_WARNINGS:'1'}
 for(const key of ['PATH','Path','SystemRoot','SYSTEMROOT','windir','WINDIR','ComSpec','COMSPEC','PATHEXT','PROCESSOR_ARCHITECTURE'])
  if(process.env[key])env[key]=process.env[key]
 const result=spawnSync(process.execPath,['--test','--test-concurrency=4',...files],{cwd:root,env,stdio:'inherit',windowsHide:true})
 if(result.error)throw result.error
 process.exitCode=Number.isInteger(result.status)?result.status:1
} catch(e){console.error(e.message);process.exitCode=1}
finally{if(dir){safe(dir);if(path.dirname(dir)!==base)throw Error('Unsafe test cleanup');fs.rmSync(dir,{recursive:true,force:true})}}
