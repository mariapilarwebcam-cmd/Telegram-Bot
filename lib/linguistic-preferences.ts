import {launchVoice,type ConversationLanguage,type VocalGender} from './audio-launch-catalog'
export type LinguisticPreferences={language:ConversationLanguage;es_female:string;es_male:string;en_female:string;en_male:string;revision:number}
type SQL={execute(input:{sql:string;args:any[]}):Promise<{rows:any[];rowsAffected?:number}>}
type DB=SQL&{transaction(mode:'write'):Promise<SQL&{commit():Promise<void>;rollback():Promise<void>;close?():void}>}
const columns=['user_id','language','es_female','es_male','en_female','en_male','revision']
const expected="CREATE TABLE user_linguistic_preferences ( user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE, language TEXT NOT NULL CHECK(language IN ('es','en')), es_female TEXT NOT NULL CHECK(length(es_female) BETWEEN 1 AND 64), es_male TEXT NOT NULL CHECK(length(es_male) BETWEEN 1 AND 64), en_female TEXT NOT NULL CHECK(length(en_female) BETWEEN 1 AND 64), en_male TEXT NOT NULL CHECK(length(en_male) BETWEEN 1 AND 64), revision INTEGER NOT NULL CHECK(typeof(revision)='integer' AND revision>=1) )"
// Preserve SQL literals: 'ES' or 'e s' must never equal the approved 'es'.
const normalize=(s:string)=>s.replace(/;\s*$/,'').split(/('(?:''|[^'])*')/g).map((part,i)=>i%2?part:part.replace(/\s+/g,' ').toLowerCase()).join('').trim()
export async function linguisticSchema(db:SQL){
 const objects=await db.execute({sql:"SELECT type,name,sql FROM sqlite_master WHERE name='user_linguistic_preferences' OR tbl_name='user_linguistic_preferences'",args:[]})
 if(!objects.rows.length)return false
 const table=objects.rows.find(x=>x.type==='table')
 if(!table||normalize(table.sql??'')!==normalize(expected)||objects.rows.some(x=>x.type==='trigger'||x.type==='index'&&x.sql))throw Error('linguistic_schema_invalid')
 return true
}
export function defaultLinguisticPreferences(language:unknown):LinguisticPreferences{return {language:language==='en'?'en':'es',es_female:'es_female_03',es_male:'es_male_03',en_female:'en_female_02',en_male:'en_male_02',revision:0}}
export function validateLinguisticPreferences(value:any):asserts value is LinguisticPreferences{
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!=='en_female,en_male,es_female,es_male,language,revision'||!['es','en'].includes(value.language)||!Number.isSafeInteger(value.revision)||value.revision<0)throw Error('linguistic_preference_invalid')
 for(const language of ['es','en'] as const)for(const gender of ['female','male'] as const){const id=value[language+'_'+gender];if(typeof id!=='string'||!id||id.length>64)throw Error('linguistic_preference_invalid');launchVoice(language,gender,id)}
}
export async function readLinguisticPreferences(db:SQL,owner:string,legacyLanguage:unknown){
 if(!await linguisticSchema(db))return {installed:false,preferences:defaultLinguisticPreferences(legacyLanguage)}
 const row=(await db.execute({sql:'SELECT '+columns.slice(1).join(',')+' FROM user_linguistic_preferences WHERE user_id=?',args:[owner]})).rows[0]
 const preferences=row?{...row} as LinguisticPreferences:defaultLinguisticPreferences(legacyLanguage)
 validateLinguisticPreferences(preferences)
 return {installed:true,preferences}
}
export function preferredVoice(p:LinguisticPreferences,gender:VocalGender){return launchVoice(p.language,gender,p[(p.language+'_'+gender) as keyof LinguisticPreferences] as string)}
export async function writeLinguisticPreferences(tx:SQL,owner:string,value:unknown){
 validateLinguisticPreferences(value)
  if(!await linguisticSchema(tx))throw Error('linguistic_schema_missing')
  const r=await tx.execute({sql:'INSERT INTO user_linguistic_preferences(user_id,language,es_female,es_male,en_female,en_male,revision) VALUES(?,?,?,?,?,?,1) ON CONFLICT(user_id) DO UPDATE SET language=excluded.language,es_female=excluded.es_female,es_male=excluded.es_male,en_female=excluded.en_female,en_male=excluded.en_male,revision=user_linguistic_preferences.revision+1 WHERE user_linguistic_preferences.revision=?',args:[owner,value.language,value.es_female,value.es_male,value.en_female,value.en_male,value.revision]})
  if(r.rowsAffected!==1)throw Error('linguistic_revision_conflict')
  // A missing row can only be created by a client holding revision zero.
  const row=(await tx.execute({sql:'SELECT '+columns.slice(1).join(',')+' FROM user_linguistic_preferences WHERE user_id=?',args:[owner]})).rows[0]
  if(!row||row.revision!==value.revision+1)throw Error('linguistic_revision_conflict')
  validateLinguisticPreferences(row);return row as LinguisticPreferences
}
export async function saveLinguisticPreferences(db:DB,owner:string,value:unknown){
 validateLinguisticPreferences(value)
 const tx=await db.transaction('write');let committing=false
 try{
  const row=await writeLinguisticPreferences(tx,owner,value)
  committing=true;await tx.commit();return row
 }catch(e){await tx.rollback().catch(()=>{});if(committing)throw Error('linguistic_commit_unconfirmed');throw e}finally{tx.close?.()}
}
