const {test} = require('node:test')
const assert = require('node:assert/strict')
const {loader} = require('./helpers/narrative-memory-harness.cjs')

const id = '5a1c21d0-5b7b-41be-a317-f72e001c23e8'
const original = {taskType:'imageInference',taskUUID:id,model:'runware:z-image@turbo',deliveryMethod:'sync',numberResults:1}
const image = {taskType:'imageInference',taskUUID:id,imageURL:'https://im.runware.ai/synthetic.webp'}
const details = (response, request = original) => Response.json({
  data:[{taskType:'getTaskDetails',taskUUID:id,request:[request],response}],
})
test('Runware only settles an exact synchronous task and never resubmits it', async () => {
  const cases = [
    [() => details({data:[image]}), 'image'],
    [() => details({errors:[{taskUUID:id,code:'invalidReferenceImagesCount'}]}), 'rejected'],
    [() => details({errors:[{taskUUID:id,code:'serviceOverloaded'}]}), 'rejected'],
    [() => details({errors:[{taskUUID:id,code:'internalServerError'}]}), 'unconfirmed'],
    [() => details({errors:[{taskUUID:'other',code:'invalidReferenceImagesCount'}]}), 'unconfirmed'],
    [() => details({errors:[{taskUUID:id,code:'invalidReferenceImagesCount'}],data:[image]}), 'unconfirmed'],
    [() => details({data:[image]}, {...original, deliveryMethod:'async'}), 'unconfirmed'],
    [() => details({data:[{...image,imageURL:'https://other.invalid/photo'}]}), 'unconfirmed'],
    [() => details({data:[{...image,NSFWContent:true}]}), 'unconfirmed'],
    [() => Response.json({data:[],errors:[{taskUUID:id,code:'taskNotFound'}]}), 'unconfirmed'],
    [() => new Response(null,{status:401}), 'unconfirmed'],
    [() => details({}), 'unconfirmed'],
    [() => { throw Error('connection lost') }, 'unconfirmed'],
  ]
  for (const [reply, expected] of cases) {
    const requests = []
    const lookup = loader({env:{RUNWARE_API_KEY:'test-only'},fetch:async (url,init) => {
      requests.push([url,JSON.parse(init.body)])
      return reply()
    }})('lib/runware.ts').lookupRunwareImageTask
    assert.equal((await lookup(id,new AbortController().signal)).kind,expected)
    assert.deepEqual(requests,[['https://api.runware.ai/v1',[{taskType:'getTaskDetails',taskUUID:id}]]])
  }
})
