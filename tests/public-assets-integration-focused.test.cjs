const {test}=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript')
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8')
function compileSource(source,env={}){
 const exports={}
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{exports,process:{env},require:n=>{assert.equal(n,'./levels');return{}},URL})
 return exports
}
function modules(env){
 const constants=compileSource(read('lib/constants.ts'),env),outfits=compileSource(read('lib/outfits.ts'),env)
 const source=ts.createSourceFile('gacha.tsx',read('app/gacha/page.tsx'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
 let expression
 function visit(n){if(ts.isVariableDeclaration(n)&&n.name.getText(source)==='getPrizeImageUrl')expression=n.initializer.getText(source);ts.forEachChild(n,visit)}
 visit(source);assert(expression)
 return{constants,outfits,gacha:compileSource('export const getPrizeImageUrl='+expression,env)}
}
const manifest=compileSource(read('lib/public-assets.ts')).PUBLIC_ASSET_KEYS
for(const base of [undefined,'https://assets.example.invalid','https://assets.example.invalid/']){
 test('all public URL builders use only the independent assets base '+base,()=>{
  const m=modules({NEXT_PUBLIC_ASSETS_BASE_URL:base,NEXT_PUBLIC_R2_PUBLIC_URL:'https://commercial.example.invalid'})
  const prefix=(base||'').replace(/\/$/,'')
  for(const key of manifest){
   let url
   if(/^(female|male)_/.test(key)){const gender=key.split('_')[0],archetype=key.slice(gender.length+1,-4);url=m.constants.getCharacterImageUrl(archetype,gender);assert.equal(url,prefix+'/'+key+'?v=8')}
   else if(key.startsWith('items/gacha/')){url=m.gacha.getPrizeImageUrl(path.basename(key,'.png'));assert.equal(url,prefix+'/'+key)}
   else{const id=path.basename(key,'.jpg');url=m.outfits.getItemImageUrl(id);assert.equal(url,prefix+'/item/'+id+'.jpg')}
   assert(!url.includes('commercial.example.invalid'))
   const p=new URL(url,'https://assets.example.invalid').pathname
   assert(fs.statSync(path.join(root,'public',p)).isFile())
  }
 })
}
test('both outfit aliases resolve to exactly the same bytes',()=>{
 const m=modules({})
 for(const id of Object.keys(m.outfits.OUTFIT_GENDERS)){
  assert.deepEqual(fs.readFileSync(path.join(root,'public/item',id+'.jpg')),fs.readFileSync(path.join(root,'public/items',id+'.jpg')))
 }
})
test('public directory contains only the allowlisted assets and preexisting app icon',()=>{
 function walk(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{const p=path.join(dir,e.name);assert(!fs.lstatSync(p).isSymbolicLink());return e.isDirectory()?walk(p):[path.relative(path.join(root,'public'),p).replaceAll('\\','/')]})}
 assert.deepEqual(walk(path.join(root,'public')).sort(),[...manifest,'icon.png'].sort())
})
test('legacy rights identity and delivery are independent of the public assets base',()=>{
 const env={NEXT_PUBLIC_R2_PUBLIC_URL:'https://legacy.example.invalid',NEXT_PUBLIC_ASSETS_BASE_URL:'https://assets.example.invalid'}
 // Real canonical delivery function, with no SQL/provider dependency invoked.
 const exports={}
 vm.runInNewContext(ts.transpileModule(read('lib/photo-rights.ts'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{exports,process:{env},require:()=>({}),URL})
 const photo={id:7,storage_access:'public',storage_namespace:'legacy-public:https://legacy.example.invalid',original_key:'orig/owned.webp',preview_key:'blur/owned.webp'}
 assert.equal(exports.photoDeliveryReference(photo),'https://legacy.example.invalid/orig/owned.webp')
 env.NEXT_PUBLIC_ASSETS_BASE_URL='https://changed.example.invalid'
 assert.equal(exports.photoDeliveryReference(photo,'preview'),'https://legacy.example.invalid/blur/owned.webp')
 assert(!fs.existsSync(path.join(root,'public/orig')))
 assert(!fs.existsSync(path.join(root,'public/blur')))
})
test('recovery and isolated SQL directories are excluded from both Git and Vercel',()=>{
 for(const file of ['.gitignore','.vercelignore']){
  const contents=read(file)
  assert(contents.split(/\r?\n/).includes('.public-assets-recovery-*/'))
  assert(contents.split(/\r?\n/).includes('.local-test-tmp/'))
 }
})
