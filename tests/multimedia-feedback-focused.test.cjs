'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {createElement}=require('react')
const {renderToStaticMarkup}=require('react-dom/server')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const {MultimediaFeedback}=loader({'react/jsx-runtime':require('react/jsx-runtime')})('components/MultimediaFeedback.tsx')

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
