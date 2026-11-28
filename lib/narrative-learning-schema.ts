import {createHash} from 'node:crypto'
export const LEARNING_DDL=[{"name":"narrative_learning_feedback","hash":"53d9c403c1012614338c8fa64795eec9bec91a04797ebfee5b3c0988246edf4c"},{"name":"narrative_feedback_pending","hash":"db4b71497f9a18e16a79bd2e84aa17222129cf3acba4d30f3479a2635edf6e48"},{"name":"narrative_feedback_owner","hash":"744769f8dc6a44d084fd6967d4a19b0001fe4caa1b483a9c19e7a603ea0f0ab7"},{"name":"narrative_feedback_revision","hash":"7dafc01a7a066ebe01831b9507d55d81eb24453487cf9ae032fd23a42dbea488"}]
export async function individualFeedbackInstalled(db:{execute:(q:any)=>Promise<any>}){
 const names=LEARNING_DDL.map(x=>x.name),result=await db.execute({sql:'SELECT name,sql FROM sqlite_schema WHERE name IN('+names.map(()=>'?').join(',')+')',args:names})
 if(!result.rows.length)return false
 if(Number((await db.execute('PRAGMA foreign_keys')).rows[0]?.foreign_keys)!==1)throw Error('individual_feedback_schema_invalid')
 if(result.rows.length!==names.length||LEARNING_DDL.some(x=>!result.rows.some((r:any)=>r.name===x.name&&typeof r.sql==='string'&&createHash('sha256').update(r.sql.replace(/\s+/g,' ').trim().replace(/;$/,'')).digest('hex')===x.hash)))throw Error('individual_feedback_schema_invalid')
 const extra=await db.execute("SELECT name FROM sqlite_schema WHERE tbl_name='narrative_learning_feedback' AND name NOT LIKE 'sqlite_autoindex_%'")
 if(extra.rows.some((r:any)=>!names.includes(r.name)))throw Error('individual_feedback_schema_invalid')
 return true
}
