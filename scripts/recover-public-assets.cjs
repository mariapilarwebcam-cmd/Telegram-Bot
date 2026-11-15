// Run from the ordinary Windows PowerShell account. No credentials are embedded.
'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {execFileSync}=require('node:child_process')
const ROOT=path.resolve(__dirname,'..')
const INVENTORY=path.join(process.env.USERPROFILE||'C:/Users/user','Downloads','taboo-realm-r2-inventory.json')
const ENDPOINT='https://06d450fdb482770c2c38450d4e45b9d4.r2.cloudflarestorage.com'
const BUCKET='taboo-realm-references',PROFILE='taboo-r2-readonly'
const AWS='C:/Program Files/Amazon/AWSCLIV2/aws.exe'
const INVENTORY_SHA='bc37a027032f0b8664f7aebb6632d46237c0451d57c1f70829b94b3705fbb2e0'
const hash=b=>crypto.createHash('sha256').update(b).digest('hex')
function assert(ok,message){if(!ok)throw Error(message)}
function safe(p){
 const absolute=path.resolve(p),relative=path.relative(ROOT,absolute)
 assert(relative!==''&&!relative.startsWith('..')&&!path.isAbsolute(relative),'Path outside approved repository')
 let current=path.parse(absolute).root
 for(const part of absolute.slice(current.length).split(path.sep)){
  current=path.join(current,part)
  if(fs.existsSync(current))assert(!fs.lstatSync(current).isSymbolicLink(),'Symlink/junction rejected: '+current)
 }
 return absolute
}
function ensureDirectory(p){safe(p);fs.mkdirSync(p,{recursive:true});safe(p)}
async function main(){
 const args=process.argv.slice(2)
 assert(args.length===0||(args.length===1&&args[0]==='--download'),'Use no arguments for preflight, or --download')
 const download=args[0]==='--download'
 assert(ROOT.toLowerCase()==='c:\\users\\user\\telegram-bot','Unexpected repository')
 const raw=fs.readFileSync(INVENTORY)
 assert(hash(raw)===INVENTORY_SHA,'Inventory differs from the reviewed snapshot')
 const objects=JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''))
 assert(objects.length===387,'Unexpected inventory count')
 const byKey=new Map(objects.map(o=>[o.Key,o]))
 assert(byKey.size===387,'Duplicate inventory keys')
 const manifest=fs.readFileSync(path.join(ROOT,'lib/public-assets.ts'),'utf8')
 const match=/Object\.freeze\((\[[\s\S]*?\])\)/.exec(manifest)
 assert(match,'Cannot parse manifest')
 const keys=JSON.parse(match[1])
 const previous=JSON.parse(fs.readFileSync(path.join(ROOT,'docs/public-assets-local-report.json'),'utf8'))
 assert(keys.length===111&&new Set(keys).size===111&&JSON.stringify(previous.missing)===JSON.stringify(keys),'Unexpected manifest/report')
 const mappings=keys.map(key=>{
  assert(/^(female_[a-z_]+\.jpg|male_[a-z_]+\.jpg|items?\/outfit_[a-z_]+\.jpg|items\/gacha\/icon_[a-z_]+\.png)$/.test(key),'Unapproved key')
  assert(key!=='female_demon_girl.jpg','Extra avatar forbidden')
  const source=key.startsWith('items/')?'item/'+key.slice(6):key
  const meta=byKey.get(source)
  assert(meta&&Number.isSafeInteger(meta.Size)&&meta.Size>0&&typeof meta.ETag==='string'&&meta.LastModified,'Missing metadata: '+source)
  const destination=safe(path.join(ROOT,'public',key))
  assert(!fs.existsSync(destination),'Destination already exists; nothing will be overwritten: '+key)
  return{source,key,destination,meta}
 })
 const unique=[...new Map(mappings.map(m=>[m.source,m])).values()]
 const downloadBytes=unique.reduce((n,m)=>n+m.meta.Size,0),publicBytes=mappings.reduce((n,m)=>n+m.meta.Size,0)
 assert(unique.length===95&&downloadBytes===26720652&&publicBytes===29331009,'Reviewed mapping/totals changed')
 const sharp=require('sharp')
 console.log(JSON.stringify({mode:download?'download':'preflight',objects:95,destinations:111,downloadBytes,publicBytes,inventorySHA256:INVENTORY_SHA}))
 if(!download){console.log('Preflight passed. No files written and no network requests.');return}
 assert(fs.existsSync(AWS),'AWS CLI executable missing')
 // Validate visibility before creating staging files. No credential file is opened by this script.
 const profiles=execFileSync(AWS,['configure','list-profiles'],{encoding:'utf8',windowsHide:true})
 assert(profiles.split(/\r?\n/).includes(PROFILE),'Required read-only profile is unavailable')
 // Dedicated staging remains on failure for inspection. There are no automatic retries or deletions.
 const stage=safe(path.join(ROOT,'.public-assets-recovery-'+crypto.randomUUID()))
 fs.mkdirSync(stage)
 const records=new Map()
 for(const m of unique){
  const target=safe(path.join(stage,m.source))
  ensureDirectory(path.dirname(target))
  assert(!fs.existsSync(target),'Staging file exists')
  const output=execFileSync(AWS,['s3api','get-object','--bucket',BUCKET,'--key',m.source,
   '--if-match',m.meta.ETag,'--endpoint-url',ENDPOINT,'--profile',PROFILE,
   '--output','json','--no-cli-pager',target],{encoding:'utf8',windowsHide:true,
    env:{...process.env,AWS_MAX_ATTEMPTS:'1',AWS_PAGER:'',AWS_CLI_AUTO_PROMPT:'off'},
    maxBuffer:1024*1024})
  const response=JSON.parse(output),bytes=fs.readFileSync(target)
  assert(bytes.length===m.meta.Size&&Number(response.ContentLength)===m.meta.Size,'Size mismatch: '+m.source)
  assert(response.ETag===m.meta.ETag,'ETag changed: '+m.source)
  const png=m.source.endsWith('.png')
  assert(png?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):bytes[0]===255&&bytes[1]===216&&bytes[2]===255,'Invalid magic: '+m.source)
  const image=sharp(bytes,{failOn:'warning',limitInputPixels:40000000})
  const info=await image.metadata()
  assert(info.format===(png?'png':'jpeg')&&info.width>0&&info.height>0&&(!info.pages||info.pages===1),'Invalid image: '+m.source)
  await image.raw().toBuffer() // Full decode, without changing the downloaded file.
  records.set(m.source,{source:m.source,size:bytes.length,sha256:hash(bytes),etag:response.ETag,lastModified:response.LastModified,width:info.width,height:info.height})
  console.log('Verified '+records.size+'/95 '+m.source)
 }
 // All downloads must pass before the first public file is created.
 for(const m of mappings){safe(m.destination);assert(!fs.existsSync(m.destination),'Destination appeared: '+m.key)}
 const completed=[]
 for(const m of mappings){
  ensureDirectory(path.dirname(m.destination))
  fs.copyFileSync(path.join(stage,m.source),m.destination,fs.constants.COPYFILE_EXCL)
  assert(hash(fs.readFileSync(m.destination))===records.get(m.source).sha256,'Copy integrity failure: '+m.key)
  completed.push({source:m.source,destination:'public/'+m.key,...records.get(m.source)})
 }
 fs.writeFileSync(path.join(stage,'verification.json'),JSON.stringify({downloadBytes,publicBytes,files:completed},null,2),{flag:'wx'})
 const checked=execFileSync(process.execPath,[path.join(ROOT,'scripts/check-static-public-assets.cjs')],{encoding:'utf8',windowsHide:true,cwd:ROOT})
 const result=JSON.parse(checked)
 assert(result.present.length===111&&result.invalid.length===0&&result.missing.length===0,'Static checker failed')
 console.log(JSON.stringify({success:true,downloadedObjects:95,publicFiles:111,downloadBytes,publicBytes,verificationReport:path.join(stage,'verification.json'),stagingRetained:true},null,2))
}
main().catch(error=>{console.error('STOP: '+error.message);console.error('No automatic retry. Existing/staged files were not deleted.');process.exitCode=1})
