import { publicAssetType } from './public-assets'

// Minimal binding contract: no Cloudflare dependency or S3 secrets required.
interface StoredAsset { body?:ReadableStream<Uint8Array>; size:number }
export interface Env {
  PUBLIC_ASSETS_BUCKET:{get(key:string):Promise<StoredAsset|null>;head(key:string):Promise<StoredAsset|null>}
  PUBLIC_ASSETS_HOST:string
}
const common={'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}
function error(status:number,head:boolean,allow?:string){return new Response(head?null:'Asset unavailable',{status,headers:{...common,'Cache-Control':'no-store',...(allow?{Allow:allow}:{})}})}
export function allowedPublicKey(raw:string,host:string):{key:string;type:string}|null{
  if(typeof raw!=='string'||typeof host!=='string')return null
  if(!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(host)||host.includes('..'))return null
  // Reject encoded/ambiguous URLs instead of decoding a client-controlled key.
  if(/[\x00-\x20\x7f\\%]/.test(raw))return null
  const match=/^https:\/\/([^/?#]+)(\/[^?#]*)?(?:\?([^#]*))?$/.exec(raw)
  if(!match||match[1]!==host)return null
  const pathname=match[2]||'/'
  if(pathname.includes('//')||pathname.split('/').some(p=>p==='.'||p==='..'))return null
  if(match[3]!==undefined&&match[3]!=='v=8')return null
  const key=pathname.slice(1),type=publicAssetType(key)
  return type?{key,type}:null
}
export default {async fetch(request:Request,env:Env):Promise<Response>{
  const head=request.method==='HEAD'
  if(request.method!=='GET'&&!head)return error(405,false,'GET, HEAD')
  const asset=allowedPublicKey(request.url,env.PUBLIC_ASSETS_HOST)
  if(!asset)return error(404,head)
  try{
    const object=await (head?env.PUBLIC_ASSETS_BUCKET.head(asset.key):env.PUBLIC_ASSETS_BUCKET.get(asset.key))
    if(!object)return error(404,head)
    if(!Number.isSafeInteger(object.size)||object.size<0||(!head&&!object.body))return error(503,head)
    // Do not forward object metadata, redirects, arbitrary headers or a client-supplied key.
    return new Response(head?null:object.body,{headers:{...common,'Content-Type':asset.type,'Content-Length':String(object.size),
      'Cache-Control':'public, max-age=300','Cross-Origin-Resource-Policy':'cross-origin'}})
  }catch{return error(503,head)}
}}
