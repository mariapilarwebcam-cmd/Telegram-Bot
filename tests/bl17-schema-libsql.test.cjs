'use strict'
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process')
test('027 installs and rolls back on exported reference schema with local libSQL and explicit closure',()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'bl17-libsql-'))
 const result=spawnSync(process.execPath,[path.join(__dirname,'helpers/bl17-libsql-schema.cjs'),path.join(temp,'disposable.db')],{encoding:'utf8',timeout:45000})
 assert.equal(result.status,0,result.stdout+result.stderr);const stats=JSON.parse(result.stdout.trim());assert.equal(stats.open,0);assert.equal(stats.transactions,0)
})
