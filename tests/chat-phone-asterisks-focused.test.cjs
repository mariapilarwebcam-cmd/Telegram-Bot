'use strict'
const assert=require('node:assert/strict')
const {test}=require('node:test')
const {loader}=require('./helpers/narrative-memory-harness.cjs')
const {withoutImmersiveProviderArtifacts}=loader()('lib/dialogue-format.ts')
test('immersive dialogue preserves asterisks around fictional actions',()=>{
 const scene='*Se ríe.* ¡Buenas noches!'
 assert.equal(withoutImmersiveProviderArtifacts(scene),scene)
})
