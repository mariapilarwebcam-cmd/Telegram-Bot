'use strict'
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript')
const root=path.resolve(__dirname,'../..')
function load(){const exports={};const source=ts.transpileModule(fs.readFileSync(path.join(root,'lib/gem-exchange-operations.ts'),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;vm.runInNewContext(source,{exports,Error,JSON,Number,require(id){if(id==='./acquired-messages')return require('./narrative-memory-harness.cjs').loader()('lib/acquired-messages.ts');throw Error('Unexpected dependency '+id)}});return exports}
function migration(){return fs.readFileSync(path.join(root,'migrations/028_frontend_operation_contracts.sql'),'utf8')}
module.exports={load,migration,root}
