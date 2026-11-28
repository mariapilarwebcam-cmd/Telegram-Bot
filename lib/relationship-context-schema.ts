import {createHash} from 'node:crypto'
export const RELATIONSHIP_DDL=[{"name":"relationship_context_states","hash":"a1586a717afd20d3859ddddacd9a0ed25499dc22bf40235253c463ee5eaab9e5"},{"name":"relationship_context_owner","hash":"fe1e23897ca6b5886c3110fa6fc5e406cf395c1321f135a19e987973b8058b27"},{"name":"relationship_context_revision","hash":"7b874b0962a27c1ce79f3cba6e8bd8ccb89ac0124b075bf451f4befefafae4dc"}]
export async function relationshipSchema(db:{execute:(q:any)=>Promise<any>}){
 const r=await db.execute("SELECT name,sql FROM sqlite_schema WHERE tbl_name='relationship_context_states' AND name NOT LIKE 'sqlite_autoindex_%'")
 if(!r.rows.length)return false
 if(r.rows.length!==RELATIONSHIP_DDL.length||RELATIONSHIP_DDL.some(d=>!r.rows.some((x:any)=>x.name===d.name&&typeof x.sql==='string'&&createHash('sha256').update(x.sql.replace(/\s+/g,' ').trim().replace(/;$/,'')).digest('hex')===d.hash)))throw Error('relationship_schema_invalid')
 if(Number((await db.execute('PRAGMA foreign_keys')).rows[0]?.foreign_keys)!==1)throw Error('relationship_schema_invalid')
 return true
}
