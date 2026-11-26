import {withPrivateRoute} from '@/lib/private-route'
import {NARRATIVE_MEMORY_ENABLED} from '@/lib/narrative-memory-policy'
import {db} from '@/lib/turso'
import {readMemory,createMemory,mutateMemory} from '@/lib/narrative-memory'
async function read(request:Request){
 if(!NARRATIVE_MEMORY_ENABLED)return Response.json({available:false,generation:null})
 const character=Number(new URL(request.url).searchParams.get('character_id')),owner=request.headers.get('x-telegram-id-validated')!
 if(!Number.isSafeInteger(character)||character<1)return Response.json({error:'invalid_character'}, {status:400})
 const s=await readMemory(db,owner,character)
 return Response.json({available:true,state:s?{epoch:s.epoch,revision:s.revision,enabled:!!s.enabled,items:s.memory.items,paused:s.memory.paused}:null,generation:s?.enabled?s.epoch:null})
}
async function write(request:Request){
 if(!NARRATIVE_MEMORY_ENABLED)return Response.json({error:'memory_disabled'}, {status:409})
 try{
  const b=await request.json(),owner=request.headers.get('x-telegram-id-validated')!
  if(!Number.isSafeInteger(b.character_id)||b.character_id<1)return Response.json({error:'invalid_character'},{status:400})
  let s=await readMemory(db,owner,b.character_id)
  if(!s){if(b.type!=='enabled'||b.value!==true||b.revision!==null)throw Error('memory_conflict');s=await createMemory(db,owner,b.character_id)}
  else if(b.epoch!==s.epoch||b.revision!==s.revision)throw Error('memory_conflict')
  const next=await mutateMemory(db,s,b)
  return Response.json({ok:true,epoch:next.epoch,revision:next.revision})
 }catch{return Response.json({error:'memory_change_unconfirmed'},{status:409})}
}
export const GET=withPrivateRoute('read',read)
export const PUT=withPrivateRoute('write',write)
