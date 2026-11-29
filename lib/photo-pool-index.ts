import {poolWardrobeSchema,wardrobeOne,type WardrobeSQL} from './pool-wardrobe-schema'
import {validPoolMatch,poolEquivalence,type PoolMatchDescriptor} from './photo-pool-matching'
// Projection only. Catalog, epoch, classification and rights remain authoritative.
export async function projectPoolMatch(tx:WardrobeSQL,photoId:string,descriptor:PoolMatchDescriptor){
 if(!validPoolMatch(descriptor)||descriptor.private)return false
 if(!await poolWardrobeSchema(tx))return false
 const p=await wardrobeOne(tx,"SELECT p.* FROM photo_assets p JOIN photo_pool_members m ON m.photo_id=p.id JOIN photo_pool_epochs e ON e.token=m.epoch_token WHERE p.id=? AND p.category='reusable' AND p.storage_access='private' AND p.character_key=? AND m.content_sha256=p.content_sha256 AND m.original_key=p.original_key AND m.preview_key=p.preview_key AND m.storage_namespace=p.storage_namespace AND m.provenance='server_generation'",[photoId,descriptor.character])
 if(!p)return false
 const stored=JSON.parse(p.metadata_json)
 if(JSON.stringify(stored.poolMatch)!==JSON.stringify(descriptor))return false
 await tx.execute({sql:'INSERT INTO photo_pool_match_index(photo_id,character_key,contract_hash,level,face_level,outfit_key,scene_key,equivalence_hash,descriptor_json) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(photo_id) DO NOTHING',args:[photoId,descriptor.character,descriptor.contract,descriptor.level,descriptor.face,descriptor.outfit,descriptor.fields.scene??'',poolEquivalence(descriptor),JSON.stringify(descriptor)]})
 return true
}
