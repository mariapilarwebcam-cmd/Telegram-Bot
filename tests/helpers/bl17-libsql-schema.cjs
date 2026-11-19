'use strict'
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {createStarsSqliteScope}=require('./stars-local-sqlite.cjs')
const scope=createStarsSqliteScope(),base=fs.readFileSync(path.join(__dirname,'../fixtures/bl17-reference-schema.sql'),'utf8'),migration=fs.readFileSync(path.join(__dirname,'../../migrations/027_telegram_support_delivery.sql'),'utf8')
;(async()=>{try{
 const db=scope.createClient({url:'file:'+process.argv[2]});await db.execute('PRAGMA foreign_keys=ON');await db.executeMultiple(base)
 await db.execute("INSERT INTO support_conversations(admin_message_id,user_id,user_message_id) VALUES(70,123,71)")
 const original=(await db.execute('SELECT * FROM support_conversations')).rows
 await db.executeMultiple('BEGIN IMMEDIATE;\n'+migration+'\nROLLBACK;')
 assert.equal((await db.execute("SELECT name FROM sqlite_schema WHERE name='telegram_delivery_policy'")).rows.length,0)
 assert.deepEqual((await db.execute('SELECT * FROM support_conversations')).rows,original)
 await db.executeMultiple(migration)
 assert.deepEqual((await db.execute('SELECT * FROM support_conversations')).rows,original)
 const expected=JSON.parse(fs.readFileSync(path.join(__dirname,'../../api/support/delivery_operations.py'),'utf8').match(/^SCHEMA_HASHES = (.+)$/m)[1])
 const hashes={};for(const row of (await db.execute('SELECT name,sql FROM sqlite_schema WHERE sql IS NOT NULL')).rows){if(Object.hasOwn(expected,row.name))hashes[row.name]=require('node:crypto').createHash('sha256').update(row.sql.trim().replace(/\s+/g,' ')).digest('hex')}
 assert.deepEqual(hashes,expected)
 assert.equal((await db.execute('PRAGMA foreign_key_check')).rows.length,0)
 assert.equal((await db.execute('PRAGMA integrity_check')).rows[0].integrity_check,'ok')
 assert.equal((await db.execute("SELECT name FROM sqlite_schema WHERE type='table' AND name IN('support_message_operations','telegram_delivery_operations','telegram_delivery_attempts','telegram_delivery_policy')")).rows.length,4)
}finally{scope.close()}const stats=scope.stats();assert.equal(stats.open,0);assert.equal(stats.pending,0);console.log(JSON.stringify(stats))})().catch(e=>{console.error(e.message);process.exitCode=1})
