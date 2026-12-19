'use strict'
const assert=require('node:assert/strict')
const fs=require('node:fs')
const phase2=require('../fixtures/redesign-phase-0/baseline-phase2-candidate-v1.json')
const {test}=require('node:test')
const {collect,stable,snapshot}=require('./capture-phase4-candidate.cjs')

test('the final candidate repeats all six routes with 044 active and preserves dialogue and funding',async()=>{
 const actual=await collect()
 assert.deepEqual(stable(actual),stable(JSON.parse(fs.readFileSync(snapshot,'utf8'))))
 assert.equal(actual.cases.length,6)
 for(const item of actual.cases){
  assert.equal(item.memory_enabled,true)
  assert.equal(item.advanced,item.funding!=='recurring_free')
  assert.equal(item.model,'deepseek/deepseek-v4-flash-0731')
  assert.equal(item.calls,3)
  assert.equal(item.facts,1)
  assert.deepEqual(item.operations,phase2.cases.find(candidate=>candidate.id===item.id).operations)
 }
})
