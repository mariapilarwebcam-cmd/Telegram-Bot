import {parsePhotoReference} from './photo-contracts'
import {LEGACY_IMAGE_KEYS} from './legacy-image-keys'
import {PUBLIC_ASSET_KEYS} from './public-assets'
// Exact configured origins plus server-reviewed paths. Provider wildcards are not trust policy.
export function trustedImageReference(value:string,legacyBase=process.env.NEXT_PUBLIC_R2_PUBLIC_URL||'',assetsBase=process.env.NEXT_PUBLIC_ASSETS_BASE_URL||''):string|null {
 if(parsePhotoReference(value))return value
 if(typeof value!=='string'||/[\\\s'"<>\x00-\x1f]/.test(value)||/%|#/.test(value))return null
 const staticPaths=new Set(PUBLIC_ASSET_KEYS.map(k=>'/'+k))
 if(value.startsWith('/')&&!value.startsWith('//'))return staticPaths.has(value)?value:null
 try {
  const url=new URL(value)
  if(url.protocol!=='https:'||url.username||url.password||/\/(?:\.|\.\.)(?:\/|$)/.test(value))return null
  for(const [base,legacy] of [[assetsBase,false],[legacyBase,true]] as const){
   if(!base)continue
   const allowed=new URL(base),prefix=allowed.pathname.replace(/\/$/,'')
   if(allowed.protocol!=='https:'||url.origin!==allowed.origin)continue
   const path=url.pathname.slice(prefix.length)
   if(!url.pathname.startsWith(prefix+'/'))continue
   if(staticPaths.has(path)&&!url.search)return url.href
   if(legacy&&LEGACY_IMAGE_KEYS.includes(path.slice(1))&&(!url.search||url.search==='?v=8'))return url.href
   // Existing orig/blur references only; private-photos and arbitrary third parties never pass.
   if(legacy&&!url.search&&/^\/(?:orig|blur)\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/.test(path))return url.href
  }
 }catch{}
 return null
}
