'use strict'
// Synthetic local reconstruction, NOT a certified production schema or backup.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {DatabaseSync}=require('node:sqlite')
const ROOT=path.resolve(__dirname,'../..')
function createFixture(dir){
 if(!path.isAbsolute(dir)||!fs.statSync(dir).isDirectory()||fs.lstatSync(dir).isSymbolicLink())throw Error('invalid_fixture_directory')
 const file=path.join(dir,'backup.db');const fd=fs.openSync(file,'wx');fs.closeSync(fd)
 const db=new DatabaseSync(file),applied=[]
 try{
  db.exec('PRAGMA foreign_keys=ON')
  db.exec(fs.readFileSync(path.join(ROOT,'tests/fixtures/outfit-legacy-schema.sql'),'utf8'))
  const support=fs.readFileSync(path.join(ROOT,'tests/fixtures/bl17-reference-schema.sql'),'utf8')
  for(const name of ['referral_commissions','support_conversations']){
   const start=support.indexOf('CREATE TABLE '+name+' ('),end=support.indexOf(');',start)
   if(start<0||end<0)throw Error('missing_reference_table');db.exec(support.slice(start,end+2))
  }
  db.exec(`CREATE TABLE gem_transactions(id INTEGER PRIMARY KEY AUTOINCREMENT,telegram_id TEXT NOT NULL,amount INTEGER NOT NULL,transaction_type TEXT NOT NULL,description TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE star_purchases(id INTEGER PRIMARY KEY AUTOINCREMENT,telegram_id TEXT NOT NULL,charge_id TEXT UNIQUE NOT NULL,package_type TEXT,package_index INTEGER,gems_added INTEGER,messages_added INTEGER,total_stars INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE subscriptions(id INTEGER PRIMARY KEY AUTOINCREMENT,telegram_id TEXT,plan TEXT,stars_paid INTEGER,telegram_charge_id TEXT,expires_at TEXT,status TEXT,cancelled_at TEXT);
  CREATE TABLE image_generations(id INTEGER PRIMARY KEY AUTOINCREMENT,telegram_id TEXT NOT NULL,character_id INTEGER NOT NULL,tag_key TEXT NOT NULL,model TEXT NOT NULL,level INTEGER NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE photo_offers(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id TEXT,image_id INTEGER,character_id INTEGER,price_gems INTEGER,source TEXT,state TEXT DEFAULT 'locked',paid_with TEXT,created_at INTEGER DEFAULT(unixepoch()),unlocked_at INTEGER,UNIQUE(user_id,image_id));
  CREATE TABLE gacha_history(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id TEXT,cost_gems INTEGER,reward_tier TEXT,reward_details TEXT,created_at INTEGER DEFAULT(unixepoch()));
  CREATE TABLE reports(id INTEGER PRIMARY KEY AUTOINCREMENT,reporter_id TEXT NOT NULL,character_id INTEGER,message_id INTEGER,message_content TEXT,reason TEXT NOT NULL,details TEXT,status TEXT DEFAULT 'pending',created_at TEXT DEFAULT(datetime('now')));
  CREATE TABLE user_tag_scores(user_id TEXT,tag TEXT,score REAL,updated_at INTEGER,PRIMARY KEY(user_id,tag));
  CREATE TABLE learned_triggers(word TEXT NOT NULL,type TEXT NOT NULL DEFAULT 'heat',weight INTEGER DEFAULT 1,PRIMARY KEY(word,type));
  CREATE TABLE message_passes(id INTEGER PRIMARY KEY AUTOINCREMENT,telegram_id TEXT,messages_remaining INTEGER,expires_at TEXT);
  CREATE TABLE referrals(id INTEGER PRIMARY KEY AUTOINCREMENT,referrer_id TEXT,referred_id TEXT UNIQUE,reward_paid INTEGER DEFAULT 0);
  CREATE TABLE telegram_ids_seen(telegram_id TEXT PRIMARY KEY,first_seen_at TEXT DEFAULT CURRENT_TIMESTAMP);`)
  for(const name of fs.readdirSync(path.join(ROOT,'migrations')).filter(n=>/^0(?:0[1-9]|1[0-9]|2[0-8])_.*\.sql$/.test(n)).sort()){
   db.exec(fs.readFileSync(path.join(ROOT,'migrations',name),'utf8'));applied.push(name)
  }
  db.exec(`INSERT INTO users(telegram_id,first_name,gems,purchased_gems,bonus_gems) VALUES('900000001','Synthetic fixture',37,20,9);
  INSERT INTO user_characters(id,telegram_id,character_name,gender,archetype)VALUES(1,'900000001','Synthetic character','female','model');
  INSERT INTO conversation_history(telegram_id,character_id,role,content)VALUES('900000001',1,'assistant','synthetic conversation never include in manifest');
  INSERT INTO gem_transactions(telegram_id,amount,transaction_type,charge_id)VALUES('900000001',37,'purchase','synthetic-charge-1');
  INSERT INTO star_purchases(telegram_id,charge_id,package_type,package_index,gems_added,messages_added,total_stars,status,applied_at)VALUES('900000001','synthetic-charge-1','gems',0,37,0,1,'applied',datetime('now'));
  INSERT INTO user_inventory(user_id,item_type,item_key)VALUES('900000001','photo_token','synthetic-token');
  INSERT INTO gacha_history(user_id,cost_gems,reward_tier,reward_details)VALUES('900000001',50,'common','{"type":"photo_token"}');
  UPDATE sqlite_sequence SET seq=seq+100 WHERE name IN ('user_inventory','conversation_history','gem_transactions');`)
  const bytes=Buffer.from('synthetic-private-media-BL20'),key='private/synthetic.webp',sha256=crypto.createHash('sha256').update(bytes).digest('hex')
  db.prepare(`INSERT INTO photo_assets(id,character_key,category,classification_reason,storage_namespace,original_key,preview_key,storage_access,content_sha256,metadata_json)VALUES('11111111-1111-4111-8111-111111111111','female_model','private','synthetic','synthetic/private',?,'private/synthetic-preview.webp','private',?,'{}')`).run(key,sha256)
  db.exec(`INSERT INTO photo_access_grants(user_id,photo_id,source,source_ref)VALUES('900000001','11111111-1111-4111-8111-111111111111','synthetic','synthetic-payment-1');`)
  if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length)throw Error('fixture_integrity_failed')
  const previewKey='private/synthetic-preview.webp',preview=Buffer.from('synthetic-private-preview-BL20')
  const inventory=[{key,size:bytes.length,sha256},{key:previewKey,size:preview.length,sha256:crypto.createHash('sha256').update(preview).digest('hex')}],objects=new Map([[key,bytes],[previewKey,preview]])
  return {file,dir,applied,inventory,objects,provenance:'synthetic-local-migrations-001-through-028',owner:'900000001',photoId:'11111111-1111-4111-8111-111111111111'}
 }finally{db.close()}
}
module.exports={createFixture,ROOT}
