const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os'),crypto=require('crypto'),{DatabaseSync}=require('node:sqlite');
const {loader}=require('./narrative-memory-harness.cjs'),root=path.resolve(__dirname,'../..');
const inheritedTemp={TEMP:process.env.TEMP,TMP:process.env.TMP},isolated=path.join(root,'.local-test-tmp');fs.mkdirSync(isolated,{recursive:true});process.env.TEMP=isolated;process.env.TMP=isolated;require('node:test').after(()=>{for(const k of ['TEMP','TMP'])if(inheritedTemp[k]===undefined)delete process.env[k];else process.env[k]=inheritedTemp[k]});
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'phase1-')),file=path.join(dir,'case.sqlite'),a=new DatabaseSync(file);
 a.exec(JSON.parse(fs.readFileSync(path.join(__dirname,'../fixtures/visual/approved-e029030.sql.json'),'utf8')).sql);a.exec(fs.readFileSync(path.join(root,'migrations/031_visual_context.sql'),'utf8').replace(/\r\n/g,'\n'));
 const before=a.prepare("SELECT type,name,sql FROM sqlite_schema ORDER BY name").all();
 a.exec(fs.readFileSync(path.join(root,'migrations/032_operational_recovery.sql'),'utf8').replace(/\r\n/g,'\n'));a.exec('PRAGMA foreign_keys=ON');
 const b=new DatabaseSync(file);b.exec('PRAGMA foreign_keys=ON');
 const clock={now:Math.floor(Date.now()/1000)};for(const native of [a,b]){native.function('unixepoch',()=>clock.now);native.function('datetime',{varargs:true},(value,...mods)=>{let at=value==='now'?clock.now*1000:Date.parse(String(value)+'Z');for(const mod of mods){const m=/^([+-]?[0-9]+) (seconds|days)$/.exec(String(mod));if(m)at+=Number(m[1])*(m[2]==='days'?86400000:1000)}return new Date(at).toISOString().slice(0,19).replace('T',' ')})}
 function adapter(n){const execute=async q=>{if(typeof q==='string')q={sql:q};const st=n.prepare(q.sql);if(st.columns().length){const rows=st.all(...(q.args??[]));return {rows,rowsAffected:n.prepare('SELECT changes() n').get().n}}const r=st.run(...(q.args??[]));return {rows:[],rowsAffected:r.changes,lastInsertRowid:r.lastInsertRowid}};return {execute,async transaction(){n.exec('BEGIN IMMEDIATE');let active=true;return {execute,async commit(){n.exec('COMMIT');active=false},async rollback(){if(active){n.exec('ROLLBACK');active=false}},close(){if(active){n.exec('ROLLBACK');active=false}}}}}}
 const A=adapter(a),B=adapter(b),load=loader({crypto,'@/lib/turso':{db:A},'./turso':{db:A}}),lib=load('lib/operational-recovery.ts'),m=load('lib/multimedia-operations.ts'),ops=load('lib/inventory-operations.ts');
 t.after(()=>{a.close();b.close();fs.rmSync(dir,{recursive:true,force:true})});
 async function reserve(funding={kind:'gems',units:15},kind='image'){
  a.exec("UPDATE users SET purchased_gems=1000,gems=1000 WHERE telegram_id='e-local-owner'");
  const requestId=crypto.randomUUID(),r=await m.reserveMultimedia(A,{owner:'e-local-owner',kind,requestId,characterId:1,fingerprint:'f',snapshot:{test:true},funding});
  return {id:r.operation.id,requestId};
 }
 async function started(id){
  const l=await m.acquireMultimediaLease(A,id,60);
  await m.withMultimediaLease(A,l,(tx,p)=>p('operation',()=>ops.markProviderStarted(tx,id)));
  clock.now+=61;
 }
 return {a,b,A,B,load,lib,m,ops,reserve,started,before,clock};
}

module.exports={fixture,loader,root};
