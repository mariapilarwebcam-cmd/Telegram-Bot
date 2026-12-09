'use strict'
const assert = require('node:assert/strict')
const {test} = require('node:test')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const {constants} = require('./helpers/character-catalog.cjs')
const {loader} = require('./helpers/bl23-r2-cost-fixture.cjs')

const jsx = (type, props) => ({type, props})
const runtime = {jsx, jsxs:jsx}
const load = loader()
const chatFile = 'app/chat/[id]/page.tsx'
const scope = '["test",7]'
const subtitle = {
 es: 'Gana 15 mensajes cuando tu amigo envíe 10 mensajes',
 en: 'Earn 15 messages when your friend sends 10 messages',
}

function expression(file, condition) {
 const ast = ts.createSourceFile(file,fs.readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true)
 function visit(node) {
  if (condition(node,ast)) return node
  return ts.forEachChild(node,visit)
 }
 const match = visit(ast)
 assert(match,file)
 if (ts.isFunctionDeclaration(match)) return match.getText(ast).replace(/^export default /,'')
 return (ts.isVariableDeclaration(match)?match.initializer:match.expression).getText(ast)
}

function evaluate(source, globals) {
 const outputs = {}
 const code = ts.transpileModule('exports.value='+source,{
  fileName:'fixture.tsx',
  compilerOptions:{jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},
 }).outputText
 vm.runInNewContext(code,{exports:outputs,require:()=>runtime,...globals})
 return outputs.value
}

const binding = name => node => ts.isVariableDeclaration(node) && node.name.getText()===name
const rendersWhen = condition => (node,ast) => ts.isJsxExpression(node) && node.expression?.getText(ast).startsWith(condition)
function elements(node, predicate) {
 if (Array.isArray(node)) return node.flatMap(child=>elements(child,predicate))
 if (node===null||typeof node!=='object') return []
 return [...(predicate(node)?[node]:[]),...elements(node.props?.children,predicate)]
}
function text(node) {
 if (Array.isArray(node)) return node.map(text).join('')
 if (node===null||node===undefined||node===false) return ''
 return typeof node==='object'?text(node.props?.children):String(node)
}

const actionsFile = 'components/MessageBalanceActions.tsx'
const MessageBalanceActions = evaluate(
 expression(actionsFile,node=>ts.isFunctionDeclaration(node)&&node.name?.text==='MessageBalanceActions'),
 load('lib/daily-claim-state.ts'),
)
for (const [lang, labels] of [
 ['es',['Recargar mensajes','Reclamar recompensa diaria','Invitar amigos','Cambiar gemas por mensajes']],
 ['en',['Top up messages','Claim daily reward','Invite friends','Exchange gems for messages']],
]) {
 test('message exhaustion actions lead to the right destinations in '+lang, () => {
  const paths=[]
  const props={lang,lastDailyClaim:null,navigate:href=>paths.push(href),onExchange:()=>paths.push('exchange modal')}
  const ready=MessageBalanceActions(props)
  const buttons=elements(ready,node=>node.type==='button')
  assert.deepEqual(buttons.map(text),labels)
  for(const button of buttons)button.props.onClick()
  assert.deepEqual(paths,['/shop','/invite#daily-rewards','/invite#referrals','exchange modal'])
  const waiting=MessageBalanceActions({...props,lastDailyClaim:new Date().toISOString()})
  assert.deepEqual(elements(waiting,node=>node.type==='button').map(text),[labels[0],labels[2],labels[3]])
  assert.doesNotMatch(text(ready),/chat_resource_unavailable|HTTP|saldo insuficiente/i)
 })
}

test('daily reward preview recognizes the server cooldown in SQLite and ISO UTC formats', () => {
 const {localDailyClaimState} = load('lib/daily-claim-state.ts')
 const now=Date.parse('2026-12-09T12:00:00Z')
 assert.equal(localDailyClaimState(null,now).canClaim,true)
 assert.equal(localDailyClaimState('2026-12-09 08:00:00',now).hoursRemaining,20)
 assert.equal(localDailyClaimState('2026-12-09T12:00:00.500Z',now+700).canClaim,false)
 assert.equal(localDailyClaimState('2026-12-08T12:00:00Z',now).canClaim,false)
 assert.equal(localDailyClaimState('2026-12-08T07:00:00-05:00',now+1000).canClaim,true)
 assert.equal(localDailyClaimState('2026-12-09 12:05:00',now).canClaim,true)
})

function chatView(result) {
 const {prepareChatIntent,pendingChat,requestChat}=load('lib/chat-request-client.ts')
 const messages=[{id:14,role:'assistant',content:'Existing conversation'}]
 const data=new Map()
 const localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}
 const state={messages,input:'My original draft',alerts:[],calls:[],blocked:false,rest:false}
 const send=async(url,init)=>{
  state.calls.push({url,body:JSON.parse(init.body)})
  return Response.json(result)
 }
 const noChange=()=>{}
 const globals={
  prepareChatIntent,pendingChat,requestChat,tgFetch:send,window:{localStorage},
  narrativeGeneration:null,characterId:7,user:{telegram_id:'test'},lang:'en',
  viewScope:{current:{capture:()=>()=>true}},input:state.input,messages,loading:false,totalUserMessages:5,
  sendingRef:{current:false},setLoading:noChange,setActiveReactionMsg:noChange,
  setChatRecovery:v=>{state.recovering=v},setChatRejected:noChange,
  setInput:v=>{state.input=v},setMessages:fn=>{state.messages=fn(state.messages)},
  setBlocked:v=>{state.blocked=v},setBlockedMessage:v=>{state.blockedMessage=v},
  setVipMessagesToday:v=>{state.vipUsed=v},setShowVipLimitModal:v=>{state.rest=v},
  alert:v=>state.alerts.push(v),console:{error(){}},
 }
 return {send:evaluate(expression(chatFile,binding('send')),globals),state,localStorage,pendingChat}
}

for (const vip of [false,true]) {
 test('an exhausted '+(vip?'VIP':'standard')+' chat preserves the draft and shows refill actions without a technical alert', async () => {
  const h=chatView({blocked:true,response:'chat_resource_unavailable',
   ...(vip?{vip_limit_reached:true,no_bonus_gems:true,vip_messages_today:200}:{})})
  await h.send()
  assert.equal(h.state.blocked,true)
  assert.equal(h.state.blockedMessage,'')
  assert.equal(h.state.rest,false)
  assert.equal(h.state.input,'My original draft')
  assert.equal(h.state.messages.length,1)
  assert.deepEqual(h.state.alerts,[])
  assert.equal(h.state.calls.length,1)
  assert.equal(h.pendingChat(h.localStorage,scope),null)
  if(vip)assert.equal(h.state.vipUsed,200)
 })
}

test('the existing VIP rest notice remains distinct from message exhaustion', async () => {
 const h=chatView({blocked:true,vip_limit_reached:true,no_bonus_gems:false,vip_messages_today:200})
 await h.send()
 assert.equal(h.state.rest,true)
 assert.equal(h.state.blocked,false)
 assert.equal(h.state.vipUsed,200)
})

for (const vip of [false,true]) {
 test('opening distinguishes '+(vip?'VIP access rejection':'message exhaustion')+' without creating a replacement greeting', async () => {
  const {openingMode,requestChatOpening}=load('lib/chat-opening-client.ts')
  const calls=[],state={}
  const noChange=()=>{}
  const start=evaluate(expression(chatFile,binding('startOpening')),{
   openingMode,requestChatOpening,tgFetch:async url=>{
    calls.push(url)
    return Response.json({blocked:true,response:vip?'VIP access required':'internal balance detail',...(vip?{vip_expired:true}:{})},
      {status:vip?403:200})
   },
   AbortController,historyLoaded:true,user:{telegram_id:'test',bonus_gems:1},character:{id:7},messages:[],
   characterId:7,openingBusyRef:{current:false},sendingRef:{current:false},autoStartRef:{current:false},
   openingAbortRef:{current:null},openingScopeRef:{current:scope},onboardingState:()=>({complete:true}),
   GEM_COSTS:{message:1},isVip:false,activePass:null,openingWaitUntil:0,
   setLoading:noChange,setOpeningNotice:noChange,setBlocked:v=>{state.blocked=v},
   setBlockedMessage:v=>{state.blockedMessage=v},
  })
  await start()
  assert.equal(state.blocked,true)
  assert.equal(state.blockedMessage,vip?'VIP access required':'')
  assert.deepEqual(calls,['/api/start-chat'])
 })
}

test('empty opening and exhausted chat render the same action set', () => {
 const actions=jsx('actions',{children:'Refill actions'})
 const opening=evaluate(expression(chatFile,rendersWhen('openingNotice&&')),{
  openingNotice:'messages_required',messages:[],messageBalanceActions:actions,lang:'en',
 })
 const modal=evaluate(expression(chatFile,rendersWhen('blocked && !blockedMessage')),{
  blocked:true,blockedMessage:'',messageBalanceActions:actions,t:{close:'Close'},lang:'en',
 })
 assert.equal(elements(opening,node=>node===actions).length,1)
 assert.equal(elements(modal,node=>node===actions).length,1)
 const rewards=fs.readFileSync('app/invite/page.tsx','utf8')
 assert.match(rewards,/<section id="daily-rewards"/)
 assert.match(rewards,/<section id="referrals"/)
})

for (const lang of ['es','en']) {
 test('referral banner shows the server reward and condition with a message icon in '+lang, () => {
  const paths=[]
  const t=load('lib/i18n.ts').getTranslations(lang)
  const banner=evaluate(expression('app/page.tsx',rendersWhen('shouldShowInviteBanner &&')),{
   ...constants,t,shouldShowInviteBanner:true,router:{push:path=>paths.push(path)},dismissInviteBanner(){},
  })
  assert.equal(constants.REFERRAL_MESSAGES,15)
  assert.equal(constants.REFERRAL_MIN_MESSAGES,10)
  assert(text(banner).includes(subtitle[lang]))
  assert.match(text(banner),/💌\+15/)
  assert.doesNotMatch(text(banner),/💎|\+10/)
  elements(banner,node=>node.type==='button')[0].props.onClick()
  assert.deepEqual(paths,['/invite#referrals'])
 })
}
