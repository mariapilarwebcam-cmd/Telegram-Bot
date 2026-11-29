export const POOL_WARDROBE_SCHEMA={
 "photo_pool_match_index": "CREATE TABLE photo_pool_match_index (\n photo_id TEXT PRIMARY KEY REFERENCES photo_assets(id) ON DELETE CASCADE,\n character_key TEXT NOT NULL,contract_hash TEXT NOT NULL CHECK(length(contract_hash)=64),\n level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 5),face_level INTEGER NOT NULL CHECK(face_level BETWEEN 1 AND 5),\n outfit_key TEXT,scene_key TEXT NOT NULL,equivalence_hash TEXT NOT NULL CHECK(length(equivalence_hash)=64),\n descriptor_json TEXT NOT NULL CHECK(json_valid(descriptor_json) AND length(CAST(descriptor_json AS BLOB))<=2048),\n created_at INTEGER NOT NULL DEFAULT(unixepoch())\n)",
 "visual_wardrobe_states": "CREATE TABLE visual_wardrobe_states (\n user_id TEXT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,\n character_id INTEGER NOT NULL REFERENCES user_characters(id) ON DELETE CASCADE,\n revision INTEGER NOT NULL DEFAULT 0 CHECK(typeof(revision)='integer' AND revision BETWEEN 0 AND 9007199254740991),\n state_json TEXT NOT NULL CHECK(json_valid(state_json) AND length(CAST(state_json AS BLOB))<=1024),\n PRIMARY KEY(user_id,character_id)\n) WITHOUT ROWID",
 "photo_pool_match_contract": "CREATE INDEX photo_pool_match_contract ON photo_pool_match_index(character_key,contract_hash,level,face_level,outfit_key)",
 "photo_pool_match_scene": "CREATE INDEX photo_pool_match_scene ON photo_pool_match_index(character_key,scene_key,outfit_key)"
} as const
export type WardrobeSQL={execute:(q:any)=>Promise<any>}
export const wardrobeOne=async(db:WardrobeSQL,sql:string,args:any[]=[]) => (await db.execute({sql,args})).rows[0] as any
const normalize=(s:string)=>s.trim().replace(/;$/,'').replace(/\s+/g,' ')
export async function poolWardrobeSchema(db:WardrobeSQL){
 const names=Object.keys(POOL_WARDROBE_SCHEMA),tables=['photo_pool_match_index','visual_wardrobe_states']
 const rows=(await db.execute({sql:'SELECT name,sql FROM sqlite_schema WHERE name IN('+names.map(()=>'?').join(',')+') OR tbl_name IN(?,?)',args:[...names,...tables]})).rows.filter((r:any)=>!String(r.name).startsWith('sqlite_autoindex_'))
 if(!rows.length)return false
 if(rows.length!==names.length||names.some(n=>normalize(String(rows.find((r:any)=>r.name===n)?.sql??''))!==normalize(POOL_WARDROBE_SCHEMA[n as keyof typeof POOL_WARDROBE_SCHEMA])))throw Error('pool_wardrobe_schema_incompatible')
 return true
}
