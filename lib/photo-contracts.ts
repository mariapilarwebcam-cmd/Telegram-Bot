// Pure contracts: no database, credentials, provider or storage access.
export type PhotoCategory = 'reusable' | 'private' | 'exclusive' | 'unclassified'
export function classifyHistoricalPhoto(e: {
  characterVerified: boolean; provenance: 'curated_static' | 'generated' | 'unknown';
  personalized?: boolean; exclusive?: boolean; commercialVerified?: boolean;
}): {category: PhotoCategory; reason: string} {
  if (e.exclusive) return {category:'exclusive',reason:'exclusive_product_evidence'}
  if (e.personalized) return {category:'private',reason:'personalized_content_evidence'}
  if (!e.characterVerified) return {category:'unclassified',reason:'identity_not_verified'}
  if (e.provenance==='curated_static' || (e.commercialVerified && e.personalized===false))
    return {category:'reusable',reason:'verified_commercial_provenance'}
  return {category:'unclassified',reason:'insufficient_provenance'}
}
export function historicalObjectIdentity(value: string, bucket: string, publicBase?: string): string | null {
  if (!bucket || !value || value.includes('\\') || /[\x00-\x20]/.test(value)) return null
  let key=value
  if (/^https?:/i.test(value)) {
    if (!publicBase) return null
    try { const base=new URL(publicBase),url=new URL(value)
      if(url.origin!==base.origin || url.username || url.password || url.hash) return null
      const prefix=base.pathname.replace(/\/$/,'')+'/'
      if(!url.pathname.startsWith(prefix)) return null
      key=url.pathname.slice(prefix.length)+url.search
    } catch { return null }
  }
  // Only the reviewed cache-buster of curated static JPGs can be discarded.
  key=key.replace(/^([a-z0-9_]+_[1-4]\.jpg)\?v=8$/,'$1')
  if(!key || key.startsWith('/') || key.split('/').some(s=>s==='.'||s==='..') || /[%?#]/.test(key))return null
  return JSON.stringify([bucket,key])
}
const uuid='[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
export function photoReference(photoId: string, variant: 'original'|'preview'='original'): string {
  if(!new RegExp('^'+uuid+'$').test(photoId))throw new Error('invalid_photo_id')
  return '/api/photos/content?photo_id='+photoId+'&variant='+variant
}
export function parsePhotoReference(value: string): {photoId:string;variant:'original'|'preview'}|null {
  const m=new RegExp('^/api/photos/content\\?photo_id=('+uuid+')&variant=(original|preview)$').exec(value)
  return m ? {photoId:m[1],variant:m[2] as 'original'|'preview'} : null
}
export function privatePhotoReferenceForKey(key: string, variant: 'original'|'preview'='original'): string|null {
  const m=new RegExp('^private-photos/v1/original/('+uuid+')\\.webp$').exec(key)
  return m ? photoReference(m[1],variant) : null
}
export function privatePhotoFlowEnabled(): boolean { return process.env.PHOTO_PRIVATE_DELIVERY_ENABLED==='true' }
// Read-only gradual cataloging. Callers supply reviewed provenance, never a client assertion.
export function planHistoricalPhoto(row:{id:number;archetype:string;gender:string;character_key?:string;
  r2_key:string;blur_r2_key?:string|null;prompt_used?:string|null;tag_key?:string|null},
  input:{bucket:string;publicBase?:string;personalizedEvidence?:boolean;exclusiveEvidence?:boolean;
    commercialEvidence?:boolean;nonPersonalizedEvidence?:boolean}) {
  const characterKey=row.gender+'_'+row.archetype
  const identityVerified=/^(female|male)$/.test(row.gender) && /^[a-z0-9_]+$/.test(row.archetype) &&
    (row.character_key===characterKey || row.character_key===row.archetype+'_'+row.gender)
  const objectIdentity=historicalObjectIdentity(row.r2_key,input.bucket,input.publicBase)
  const staticKey=new RegExp('^'+row.gender+'_'+row.archetype+'_[1-4]\\.jpg(?:\\?v=8)?$')
  const curated=row.prompt_used==='static_r2' && staticKey.test(row.r2_key) && row.tag_key?.startsWith('r2_'+row.archetype+'_'+row.gender+'_')
  const classification=classifyHistoricalPhoto({characterVerified:identityVerified&&objectIdentity!==null,
    provenance:curated?'curated_static':'unknown',personalized:input.personalizedEvidence===true?true:input.nonPersonalizedEvidence===true?false:undefined,
    exclusive:input.exclusiveEvidence||row.tag_key?.startsWith('gift:')===true,
    commercialVerified:input.commercialEvidence===true&&input.nonPersonalizedEvidence===true})
  return {imageId:row.id,characterKey,objectIdentity,...classification,
    // Public history can be reusable while still requiring an authorized storage transition.
    storageAccess:'public_legacy' as const,requiresPrivateCopy:true}
}