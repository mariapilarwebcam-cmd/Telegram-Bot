'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {createElement}=require('react')
const {renderToStaticMarkup}=require('react-dom/server')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const {MultimediaFeedback,MultimediaProgress}=loader({'react/jsx-runtime':require('react/jsx-runtime')})('components/MultimediaFeedback.tsx')

test('ordinary premium rejection uses the temporary media notice and optional confirmation remains',()=>{
 const fs=require('node:fs'),path=require('node:path')
 const root=path.resolve(__dirname,'..')
 const page=fs.readFileSync(path.join(root,'app/chat/[id]/page.tsx'),'utf8')
 const css=fs.readFileSync(path.join(root,'app/globals.css'),'utf8')
 const notice=renderToStaticMarkup(createElement(MultimediaFeedback,{kind:'image',language:'es',outcome:{error:'premium_required'}}))
 assert.match(notice,/role="status"/)
 assert.match(notice,/recursos actuales/)
 assert.doesNotMatch(notice,/dialog|modal/)
 assert.doesNotMatch(page,/showPremiumModal|setPremiumModalReason|chat-media-price/)
 assert.match(page,/setTimeout\(\(\)=>setPhotoNotice\(null\),6500\)/)
 assert.match(page,/<MultimediaProgress kind="image".*avatar=\{characterAvatar\}/)
 assert.match(page,/<MultimediaProgress kind="audio".*avatar=\{characterAvatar\}/)
 assert.match(page,/window.confirm\(quote\+/)
 assert.match(css,/@keyframes chatMediaPulse/)
})

test('progress banners use the character avatar and accessible, non-modal copy in both languages',()=>{
 const render=(kind,language)=>renderToStaticMarkup(createElement(MultimediaProgress,{kind,language,name:'Maya',avatar:'/avatars/maya.webp'}))
 for(const [kind,lang,text] of [['image','es','Maya te está preparando una imagen'],['audio','es','Maya está grabando un audio para ti'],['image','en','Maya is creating an image for you'],['audio','en','Maya is recording a voice note for you']]){
  const html=render(kind,lang)
  assert(html.includes(text))
  assert.match(html,/role="status"/)
  assert.match(html,/\/avatars\/maya\.webp/)
  assert.match(html,/chat-media-progress-dots.*aria-hidden="true"/)
  assert.doesNotMatch(html,/dialog|progressbar|[0-9]+%/)
 }
})

test('multimedia feedback renders a single polite status and an independently usable shop action',()=>{
 const render=(kind,language,outcome,onShop)=>renderToStaticMarkup(createElement(MultimediaFeedback,{kind,language,outcome,onShop}))
 for(const [kind,lang] of [['image','es'],['audio','en']]){
  const pending=render(kind,lang,{error:'operation_under_review'})
  assert.equal((pending.match(/role="status"/g)??[]).length,1)
  assert.doesNotMatch(pending,/under review|en revisión|returned|ha devuelto|dialog|button/)
  const failed=render(kind,lang,{error:'operation_failed',refunded:true})
  assert.match(failed,lang==='es'?/Se ha devuelto el recurso utilizado/:/The resource used was returned/)
 }
 assert.match(render('image','es',{error:'insufficient_gems'},()=>{}),/<button type="button">Tienda<\/button>/)
})
