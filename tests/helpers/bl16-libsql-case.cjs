'use strict'
const {createStarsSqliteScope}=require('./stars-local-sqlite.cjs'),{modules,migration}=require('./bl16-automation-fixture.cjs')
const scope=createStarsSqliteScope();(async()=>{try{const db=scope.createClient({url:'file:'+process.argv[2]});await db.execute('PRAGMA foreign_keys=ON');await db.executeMultiple(migration);const m=modules(db);await m.maintenance.runDecay(db,'tags',{batchSize:2});await m.maintenance.runDecay(db,'tags',{batchSize:2})}finally{scope.close()}console.log(JSON.stringify(scope.stats()))})().catch(e=>{console.error(e.message);process.exitCode=1})
