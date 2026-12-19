import {createHash} from 'node:crypto'
const UNIFIED_NARRATIVE_MEMORIES='26b1a22d784edd1badcc1866e9c932a9b106595db745f5e5d84ca600c583c761'
const verified=new WeakMap<object,boolean>()
export const narrativeSignatures=[{"name":"narrative_memories","hash":"5126281d5ccef2ea626d4e7560c00af2eadeedc809e3a20c4c3efbe77d90df07"},{"name":"narrative_source_window","hash":"ab3c01f3eca538e75779c712aa88a39edcd38d42a0da0102c1342e29f1fee2ac"},{"name":"narrative_owner_insert","hash":"a7502f55332513b284eafa9561f4da163ff487ade5b7b505fc1d6bbeb0e2e93a"},{"name":"narrative_identity_immutable","hash":"6558e94d98a573d8c074e98d1e9817b2cc770a097e92df214bdecfa7ace0cc35"},{"name":"narrative_revision_fence","hash":"5a28240fe3aa62adf034c2599a38ec5cbac2faea0f4a9c0d61dd61b1c2b46d33"},{"name":"narrative_character_deleted","hash":"52f5cfe37f566125285916868ec1bf98ea078f8b3c8bd0e5523c4c9ca8c2c51d"},{"name":"narrative_user_deleted","hash":"cbd4906bca7461e6c43c3367b871e8ab2422594b7234237052dfd383de4c2fd1"},{"name":"narrative_character_identity_changed","hash":"09aeed8a25d4b4187464472e5e330f3d03845eadbfeecf03ba58c36afe9ac150"}]
export async function narrativeSchema(db:{execute:(i:any)=>Promise<any>}){
 const key=db as unknown as object
 if(verified.get(key)===true)return
 const names=narrativeSignatures.map(s=>s.name);const rows=(await db.execute({sql:'SELECT name,sql FROM sqlite_schema WHERE name IN ('+names.map(()=>'?').join(',')+')',args:names})).rows;
 if(rows.length!==names.length||narrativeSignatures.some(s=>{const r=rows.find((r:any)=>r.name===s.name);const hash=typeof r?.sql==='string'?createHash('sha256').update(r.sql.replace(/\s+/g,' ').trim().replace(/;$/,'')).digest('hex'):'';return hash!==s.hash&&!(s.name==='narrative_memories'&&hash===UNIFIED_NARRATIVE_MEMORIES)}))throw Error('memory_schema_invalid')
 verified.set(key,true)
}
