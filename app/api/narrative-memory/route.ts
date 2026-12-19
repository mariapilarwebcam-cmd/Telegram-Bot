import {advancedMemoryAllowed} from '@/lib/acquired-messages'
import {economicProfile,policyFor,RESOURCE_LIMITS} from '@/lib/chat-resource-policy'
import {withPrivateRoute} from '@/lib/private-route'
import {NARRATIVE_MEMORY_ENABLED} from '@/lib/narrative-memory-policy'
import {db} from '@/lib/turso'
import {conversationProjectionInstalled} from '@/lib/conversation-projection-schema'
import {readMemory,createMemory,mutateMemory,redactSource} from '@/lib/narrative-memory'
async function read(request:Request){
 if(!NARRATIVE_MEMORY_ENABLED)return Response.json({available:false,generation:null})
 const character=Number(new URL(request.url).searchParams.get('character_id')),owner=request.headers.get('x-telegram-id-validated')!
 if(!Number.isSafeInteger(character)||character<1)return Response.json({error:'invalid_character'}, {status:400})
 const basic=await conversationProjectionInstalled(db)
 const eligible=await advancedMemoryAllowed(db,owner)
 const generationOnly=new URL(request.url).searchParams.get('generation_only')==='1'
 const s=basic||eligible||!generationOnly?await readMemory(db,owner,character):null
 let items=s?.memory.items??[]
 const ids=[...new Set(items.map(item=>Number(item.source)).filter(id=>Number.isSafeInteger(id)&&id>0))]
 if(s?.enabled&&!s.memory.paused&&!generationOnly&&ids.length){
  try{
   const rows=(await db.execute({sql:`SELECT id,content FROM conversation_history WHERE telegram_id=? AND character_id=? AND id IN (${ids.map(()=>'?').join(',')})`,args:[owner,character,...ids]})).rows
   const sources=new Map<number,string>(rows.map((row:any)=>[Number(row.id),String(row.content??'')]))
   items=items.map(item=>{
    const source=sources.get(item.source)
    if(!source||source.slice(item.start,item.end)!==item.text)return item
    const masked=redactSource(s,item.source,source)
    if(masked.excluded||masked.redacted.some(([start,end])=>start<item.end&&end>item.start))return item
    return {...item,source_excerpt:masked.text.slice(item.start,item.end)}
   })
  }catch{/* Source excerpts are optional presentation; reads never depend on legacy history availability. */}
 }
 return Response.json({available:true,basic,eligible,state:s?{epoch:s.epoch,revision:s.revision,enabled:!!s.enabled,items,paused:s.memory.paused}:null,generation:(basic||eligible)&&s?.enabled&&!s.memory.paused?s.epoch:null})
}
async function write(request:Request){
 if(!NARRATIVE_MEMORY_ENABLED)return Response.json({error:'memory_disabled'}, {status:409})
 try{
  const b=await request.json(),owner=request.headers.get('x-telegram-id-validated')!
  if(!Number.isSafeInteger(b.character_id)||b.character_id<1)return Response.json({error:'invalid_character'},{status:400})
  const tx=await db.transaction('write')
  try{
   const basic=await conversationProjectionInstalled(tx)
   const reducing=b.type==='forget'||b.type==='clear'||b.type==='enabled'&&b.value===false
   if(!basic&&!reducing&&!await advancedMemoryAllowed(tx,owner)){
    await tx.rollback()
    return Response.json({error:'memory_entitlement_required'},{status:403})
   }
   let s=await readMemory(tx,owner,b.character_id)
   if(!s){if(b.type!=='enabled'||b.value!==true||b.revision!==null)throw Error('memory_conflict');s=await createMemory(tx,owner,b.character_id)}
   else if(b.epoch!==s.epoch||b.revision!==s.revision)throw Error('memory_conflict')
   const advanced=b.type==='add'&&await advancedMemoryAllowed(tx,owner)
   const profile=b.type==='add'?policyFor(basic&&!advanced?'recurring_free':(await economicProfile(tx,owner,false)).profile):undefined
   const next=await mutateMemory(tx,s,b,profile?{items:profile.items,jsonBytes:Math.min(RESOURCE_LIMITS.memoryJSON,profile.memoryBytes-RESOURCE_LIMITS.memoryOperationalReserve)}:undefined,basic);await tx.commit()
   return Response.json({ok:true,epoch:next.epoch,revision:next.revision})
  }catch(error){if(error instanceof Error&&error.message==='memory_privacy_capacity')await tx.commit();else await tx.rollback().catch(()=>{});throw error}finally{tx.close?.()}
 }catch{return Response.json({error:'memory_change_unconfirmed'},{status:409})}
}
export const GET=withPrivateRoute('read',read)
export const PUT=withPrivateRoute('write',write)
