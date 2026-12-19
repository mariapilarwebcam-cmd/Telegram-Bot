'use strict'

const fs=require('node:fs')
const path=require('node:path')
const {createHash}=require('node:crypto')
const {captureBaseline,stableBaseline,root}=require('../helpers/phase0-baseline-harness.cjs')

const snapshot=path.join(root,'tests/fixtures/redesign-phase-0/baseline-phase4-candidate-v1.json')
const stable=report=>({...report,cases:report.cases.map(({local_ms,...item})=>item)})

async function collect(){
 const capture=await captureBaseline(undefined,{canonical:true,unified:true,semanticLearning:true})
 const stableHash=createHash('sha256').update(JSON.stringify(stableBaseline(capture))).digest('hex')
 const cases=capture.cases.map(item=>{
  const totals=item.totals
  return {
   id:item.id,profile:item.expected_profile,funding:item.funding,memory_enabled:item.memory_enabled,advanced:item.advanced_memory,
   model:item.turns[0].requested.model,calls:totals.simulated_provider_calls,
   input:item.turns.map(turn=>turn.tokens.input),output:item.turns.map(turn=>turn.tokens.output_estimate),
   sql:[totals.sql_reads,totals.sql_writes,totals.sql_transactions],facts:item.memory_facts_after.length,
   operations:item.operations,local_ms:totals.local_total_ms,
  }
 })
 return {contract:'phase4-candidate-baseline-v1',migrations:['042','043','044'],transport:'simulated',
  token_basis:capture.token_basis,timing_basis:capture.timing_basis,deterministic_sha256:stableHash,cases}
}

async function main(){
 const report=await collect()
 if(process.argv.includes('--write'))fs.writeFileSync(snapshot,JSON.stringify(report,null,2)+'\n')
 else require('node:assert/strict').deepEqual(stable(report),stable(JSON.parse(fs.readFileSync(snapshot,'utf8'))))
 for(const item of report.cases)process.stdout.write(`${item.id}: tokens=${item.input.join('/')} sql=${item.sql.join('/')} local_ms=${item.local_ms} calls=${item.calls}\n`)
}

if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1})
module.exports={collect,stable,snapshot}
