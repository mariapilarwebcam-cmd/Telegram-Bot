// Read-only audit: no downloads, copying, placeholders or activation.
const fs=require('node:fs'),path=require('node:path')
const root=path.resolve(__dirname,'..'),source=fs.readFileSync(path.join(root,'lib/public-assets.ts'),'utf8')
const match=/Object.freeze\((\[[\s\S]*?\])\)/.exec(source);if(!match)throw Error('Invalid static manifest')
const keys=JSON.parse(match[1]);const missing=[],invalid=[],present=[]
for(const key of keys){const target=path.join(root,'public',key);if(!fs.existsSync(target)){missing.push(key);continue}
 const parts=key.split('/');let p=path.join(root,'public');let linked=fs.lstatSync(p).isSymbolicLink();for(const part of parts){p=path.join(p,part);if(fs.lstatSync(p).isSymbolicLink()){linked=true;break}}
 const b=linked||!fs.lstatSync(target).isFile()?null:fs.readFileSync(target),valid=b&&(key.endsWith('.png')?b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):b.length>3&&b[0]===255&&b[1]===216&&b[2]===255)
 if(!valid)invalid.push(key);else present.push(key)
}
console.log(JSON.stringify({expected:keys.length,present,missing,invalid},null,2));if(missing.length||invalid.length)process.exitCode=1
