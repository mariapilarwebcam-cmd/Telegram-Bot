import { readFileSync, realpathSync, lstatSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { createHash } from 'node:crypto'
import { CHARACTER_REFERENCE_MANIFEST } from './character-image-reference-manifest'
export type TurboReferenceContract = Readonly<{version:1;characterKey:string;sha256:string;strength:0.65}>
export function loadCharacterReference(key:string) {
 if(typeof window!=='undefined')throw Error('runware_reference_server_only')
 const entry=CHARACTER_REFERENCE_MANIFEST[key]
 if(!entry)throw Error('runware_reference_character_invalid')
 const root=realpathSync(resolve(process.cwd(),'public')),file=join(root,entry.file)
 if(lstatSync(file).isSymbolicLink()||dirname(realpathSync(file))!==root)throw Error('runware_reference_path_invalid')
 const bytes=readFileSync(file)
 if(bytes.length!==entry.bytes||bytes.length>2*1024*1024||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255||
 createHash('sha256').update(bytes).digest('hex')!==entry.sha256)throw Error('runware_reference_integrity_invalid')
 return {contract:Object.freeze({version:1 as const,characterKey:key,sha256:entry.sha256,strength:0.65 as const}),dataURI:'data:image/jpeg;base64,'+bytes.toString('base64')}
}
export function prepareTurboReference(key:string,env:Readonly<Record<string,string|undefined>>=process.env){
 const v=env.RUNWARE_TURBO_IMG2IMG_EXPERIMENTAL
 if(v!==undefined&&v!=='false'&&v!=='true')throw Error('runware_reference_configuration_invalid')
 if(v!=='true')return undefined
 if(key!=='female_best_friends_gf'||env.RUNWARE_TURBO_IMG2IMG_PILOT!=='female_best_friends_gf')throw Error('runware_reference_pilot_not_authorized')
 return loadCharacterReference(key)
}
