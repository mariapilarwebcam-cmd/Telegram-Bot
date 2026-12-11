const {test}=require('node:test')
const assert=require('node:assert/strict')
const {loader}=require('./helpers/narrative-memory-harness.cjs')

function harness(lang){
 let cursor=0,changed=false,tree,serverStyle='natural'
 const slots=[],pending=[],requests=[]
 const JSX=(type,props)=>({type,props})
 const load=loader({
  react:{
   useId:()=>'style-description',
   useState(value){const i=cursor++;if(!(i in slots))slots[i]=value;return [slots[i],next=>{if(!Object.is(slots[i],next)){slots[i]=next;changed=true}}]},
   useRef(value){const i=cursor++;return slots[i]??={current:value}},
   useEffect(fn){const i=cursor++;if(!(i in slots)){slots[i]=true;pending.push(fn)}},
  },
  'react/jsx-runtime':{jsx:JSX,jsxs:JSX},
  '@/lib/UserContext':{useUser:()=>({user:{telegram_id:'u'},sessionVersion:1,lang})},
  '@/lib/telegram-fetch':{tgFetch:async(url,init)=>{
   requests.push({url,method:init.method??'GET',body:init.body})
   if(init.method==='PUT')serverStyle=JSON.parse(init.body).style
   return Response.json({ok:true,style:serverStyle})
  }},
 })
 const component=load('components/ConversationStylePreference.tsx')
 const root=component.default()
 function render(){cursor=0;changed=false;tree=root.type(root.props);while(pending.length)pending.shift()()}
 const nodes=(node,type)=>{
  if(Array.isArray(node))return node.flatMap(child=>nodes(child,type))
  if(!node?.props)return []
  if(typeof node.type==='function')return nodes(node.type(node.props),type)
  return [...(node.type===type?[node]:[]),...nodes(node.props.children,type)]
 }
 const text=node=>Array.isArray(node)?node.map(text).join(' '):node?.props?text(node.props.children):String(node??'')
 return {requests,component,nodes:type=>nodes(tree,type),text,async settle(){for(let i=0;i<30;i++){await Promise.resolve();if(!tree||changed)render()}}}
}

for(const lang of ['es','en'])test('Settings explains both styles and saves either selection through 039 in '+lang,async()=>{
 const h=harness(lang);await h.settle()
 const [select]=h.nodes('select')
 const [descriptions]=h.nodes('dl')
 assert.equal(select.props.value,'natural')
 assert.equal(select.props.disabled,false)
 assert.equal(select.props['aria-describedby'],descriptions.props.id)
 assert.match(h.text(descriptions),lang==='es'?/Chat natural.*predeterminado.*Telegram.*Modo inmersivo.*pensamientos/:/Natural chat.*default.*Telegram.*Immersive mode.*thoughts/)
 for(const style of ['immersive','natural']){
  h.nodes('select')[0].props.onChange({target:{value:style}})
  await h.settle()
  assert.equal(h.nodes('button')[0].props.disabled,false)
  h.nodes('button')[0].props.onClick()
  await h.settle()
  assert.equal(h.nodes('select')[0].props.value,style)
  assert.equal(h.nodes('button')[0].props.disabled,true)
 }
 assert.deepEqual(h.requests.map(item=>[item.url,item.method,item.body&&JSON.parse(item.body)]),[
  ['/api/onboarding','GET',undefined],['/api/onboarding','PUT',{style:'immersive'}],['/api/onboarding','PUT',{style:'natural'}],
 ])
 const registration=h.component.ConversationStyleField({lang,value:'natural',onChange(){}})
 assert.doesNotMatch(h.text(registration),/predeterminado| default/)
})
