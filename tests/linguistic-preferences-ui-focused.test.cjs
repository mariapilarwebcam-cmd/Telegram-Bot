const {test}=require('node:test'),assert=require('node:assert/strict'),{loader}=require('./helpers/narrative-memory-harness.cjs')
function harness(){
 const slots=[],queue=[],calls=[];let cursor=0,dirty=true,tree,user={user:{telegram_id:'u'},sessionVersion:1,lang:'es'},transport
 const react={useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return [slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value;dirty=true}]},useRef(initial){const i=cursor++;if(!(i in slots))slots[i]={current:initial};return slots[i]},useEffect(fn,deps){const i=cursor++,before=slots[i];if(!before||deps.some((d,j)=>d!==before.deps[j])){slots[i]={deps,cleanup:before?.cleanup};queue.push(()=>{slots[i].cleanup?.();slots[i].cleanup=fn()})}}}
 const load=loader({react,'react/jsx-runtime':{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})},'@/lib/UserContext':{useUser:()=>user},'@/lib/telegram-fetch':{tgFetch:async(url,init)=>{calls.push({url,init});return transport(url,init)}}})
 const component=load('components/LanguageVoicePreferences.tsx'),p=load('lib/linguistic-preferences.ts'),c=load('lib/audio-launch-catalog.ts')
 let saved=p.defaultLinguisticPreferences('es')
 transport=async(_url,init)=>{if(init?.method==='PUT'){saved={...JSON.parse(init.body),revision:saved.revision+1}}return Response.json({ok:true,preferences:saved,options:c.publicVoiceOptions()})}
 function render(){cursor=0;dirty=false;tree=component.default({});while(queue.length)queue.shift()();return tree}
 async function settle(){for(let i=0;i<15;i++){if(dirty)render();await Promise.resolve()}if(dirty)render();return tree}
 function nodes(type,...roots){const node=roots.length?roots[0]:tree;if(Array.isArray(node))return node.flatMap(x=>nodes(type,x));if(!node||typeof node!=='object')return [];return [...(node.type===type?[node]:[]),...nodes(type,node.props?.children)]}
 return {settle,render,nodes,calls,component,defaults:p.defaultLinguisticPreferences,options:c.publicVoiceOptions(),setUser(value){user=value;dirty=true},setTransport(fn){transport=fn}}
}
test('shared form keeps selections in both languages and saves once without synthesis',async()=>{
 const h=harness();await h.settle();assert.equal(h.nodes('select').length,3)
 h.nodes('select')[1].props.onChange({target:{value:'es_es_female'}});await h.settle()
 h.nodes('select')[0].props.onChange({target:{value:'en'}});await h.settle();assert.equal(h.nodes('option').filter(o=>/^en_/.test(o.props.value)).length,4)
 h.nodes('select')[1].props.onChange({target:{value:'en_us_female'}});await h.settle();h.nodes('select')[0].props.onChange({target:{value:'es'}});await h.settle();assert.equal(h.nodes('select')[1].props.value,'es_es_female')
 const save=h.nodes('button')[0];assert.equal(save.props.disabled,false);save.props.onClick();await h.settle()
 const writes=h.calls.filter(c=>c.init?.method==='PUT');assert.equal(writes.length,1);const body=JSON.parse(writes[0].init.body);assert.equal(body.es_female,'es_es_female');assert.equal(body.en_female,'en_us_female');assert.equal(body.language,'es')
 assert(h.calls.every(c=>c.url==='/api/linguistic-preferences'));assert.equal(h.nodes('audio').length,0);assert.equal(h.nodes('select')[0].props.value,'es')
})
test('unknown save outcome requires read recovery and never retries PUT automatically',async()=>{
 const h=harness();await h.settle();h.nodes('select')[1].props.onChange({target:{value:'es_latam_female'}});await h.settle()
 h.setTransport(async()=>Response.json({error:'unconfirmed'},{status:503}));h.nodes('button')[0].props.onClick();await h.settle();assert.equal(h.nodes('button')[0].props.disabled,true);assert.equal(h.nodes('p').filter(n=>n.props.role==='alert').length,1);assert.equal(h.calls.filter(c=>c.init?.method==='PUT').length,1)
 h.setTransport(async()=>Response.json({ok:true,preferences:h.defaults('es'),options:h.options}));h.nodes('button').at(-1).props.onClick();await h.settle();assert.equal(h.nodes('select')[1].props.value,'es_female_03');assert.equal(h.calls.filter(c=>c.init?.method==='PUT').length,1)
})
test('owner switch hides old selections immediately and late responses never cross sessions',async()=>{
 const h=harness();await h.settle();const finishes=[]
 h.setTransport(()=>new Promise(resolve=>{finishes.push(resolve)}));h.nodes('button').at(-1).props.onClick();await h.settle()
 h.setUser({user:{telegram_id:'other'},sessionVersion:2,lang:'en'});h.render();assert.equal(h.nodes('select').length,0)
 // The new owner's pending request is separate; its result is the only one admitted.
 await h.settle();assert.equal(finishes.length,2);finishes[0](Response.json({ok:true,preferences:h.defaults('es'),options:h.options}));await h.settle();assert.equal(h.nodes('select').length,0)
 finishes[1](Response.json({ok:true,preferences:h.defaults('en'),options:h.options}));await h.settle();assert.equal(h.nodes('select')[0].props.value,'en')
})
test('response validation rejects provider fields, stale types and incompatible options',async()=>{
 const h=harness(),valid={ok:true,preferences:h.defaults('es'),options:h.options};assert.equal(h.component.validVoicePreferenceResponse(valid),true)
 assert.equal(h.component.validVoicePreferenceResponse({...valid,preferences:{...valid.preferences,revision:'0'}}),false)
 assert.equal(h.component.validVoicePreferenceResponse({...valid,options:valid.options.map((o,i)=>i?o:{...o,voice_id:'private'})}),false)
 assert.equal(h.component.validVoicePreferenceResponse({...valid,preferences:{...valid.preferences,es_female:'es_male_03'}}),false)
})
test('form stays between interest and legal, is offered in onboarding and imports no server catalog at runtime',()=>{
 const fs=require('node:fs'),path=require('node:path'),ts=require('typescript'),root=path.resolve(__dirname,'..'),settings=fs.readFileSync(path.join(root,'app/settings/page.tsx'),'utf8'),onboarding=fs.readFileSync(path.join(root,'app/onboarding/page.tsx'),'utf8')
 assert(settings.indexOf('<LanguageVoicePreferences')>settings.indexOf('What you look for'));assert(settings.indexOf('<LanguageVoicePreferences')<settings.indexOf('Legal & support'))
 assert.match(onboarding,/step === 'preferences' && <LanguageVoicePreferences/)
 const compiled=ts.transpileModule(fs.readFileSync(path.join(root,'components/LanguageVoicePreferences.tsx'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText
 assert(!compiled.includes('require("@/lib/linguistic-preferences")'));assert(!compiled.includes('audio-launch-catalog'));assert(!compiled.includes('voice_id'));assert(!compiled.includes('deepinfra.com'))
})

test('gender and interest buttons keep the confirmed value through a rejected save',async()=>{
 const [fs,path,{default:ts},vm]=await Promise.all([import('node:fs'),import('node:path'),import('typescript'),import('node:vm')])
 const text=fs.readFileSync(path.join(__dirname,'../app/settings/page.tsx'),'utf8')
 const ast=ts.createSourceFile('settings.tsx',text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
 const handlers=[]
 let save
 function visit(node){
  if(ts.isJsxAttribute(node)&&node.name.getText(ast)==='onClick'&&/saveField\(/.test(node.getText(ast)))handlers.push(node.initializer.expression.getText(ast))
  if(ts.isVariableDeclaration(node)&&node.name.getText(ast)==='saveField')save=node.initializer.getText(ast)
  ts.forEachChild(node,visit)
 }
 visit(ast)
 assert.equal(handlers.length,3)
 const compile=code=>ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText
 for(const [index,handler] of handlers.entries()){
  let failure,calls=0
  const user={telegram_id:'u',gender:index===0?'female':'male',interested_in:'both'}
  const sandbox={user,opt:{id:'female'},saving:null,retrySeconds:0,lang:'en',setSaving(){},setError(v){failure=v},responseRetryAfter:()=>0,setRetrySeconds(){},
   setGender(){assert.fail('Unconfirmed gender became selected')},setInterest(){assert.fail('Unconfirmed interest became selected')},
   async tgFetch(url,init){assert.equal(url,'/api/onboarding');calls++;const {step,value}=JSON.parse(init.body);assert.notEqual(value,user[step==='gender'?'gender':'interested_in']);return Response.json({error:'failed'},{status:503})},
   setUser(){assert.fail('Rejected server state was applied')},refresh(){assert.fail('Explicit rejection should not need a refresh')}}
  await vm.runInNewContext(compile('const saveField='+save+'; ('+handler+')();'),sandbox)
  assert.equal(calls,1)
  assert.match(failure,/Could not save/)
 }
})
