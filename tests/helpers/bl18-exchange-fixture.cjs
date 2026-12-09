'use strict'
const fs=require('node:fs'),path=require('node:path')
const root=path.resolve(__dirname,'../..')
function load(){return require('./narrative-memory-harness.cjs').loader()('lib/gem-exchange-operations.ts')}
function migration(){return fs.readFileSync(path.join(root,'migrations/028_frontend_operation_contracts.sql'),'utf8')}
module.exports={load,migration,root}
