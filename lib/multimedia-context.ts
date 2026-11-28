import {readRelationship,sharedRelationshipPrompt} from './relationship-context'
import {resolveContentPolicy} from './content-policy'
import {NARRATIVE_MEMORY_ENABLED} from './narrative-memory-policy'
import {readMemory,filterRecentMemory,type SQL} from './narrative-memory'
// Ownership-verified server history only; no commercial learning or memory extraction.
export async function loadMultimediaConversation(db:SQL,owner:string,characterId:number,level:number,latestText?:string){
 const rows=(await db.execute({sql:"SELECT h.id,h.role,h.content FROM conversation_history h JOIN user_characters c ON c.id=h.character_id AND c.telegram_id=h.telegram_id WHERE h.telegram_id=? AND h.character_id=? AND h.role IN ('user','assistant') ORDER BY h.id DESC LIMIT 8",args:[owner,characterId]})).rows.reverse()
 const memory=NARRATIVE_MEMORY_ENABLED?await readMemory(db,owner,characterId):null
 const authorized=memory?filterRecentMemory(memory,rows):rows
 const messages:Array<{role:string;content:string}>=authorized.filter((r:any)=>typeof r.content==='string').map((r:any)=>({role:r.role as string,content:r.content.replace(/\[\[(?:audio|photo):[^\]]*\]\]/g,'').replace(/!\[[^\]]*\]\([^)]*\)/g,'').replace(/https?:\/\/\S+/g,'[link]').slice(0,600)}))
 const policy=resolveContentPolicy(level,{latestText,history:authorized.filter((r:any)=>typeof r.content==='string'),rememberedPreference:memory?.enabled?memory.memory.pace:undefined})
 let relationshipPrompt=''
 try{const r=await readRelationship(db,owner,characterId,-1,memory);relationshipPrompt=sharedRelationshipPrompt(r?.view??null)}catch{/* Optional state never breaks an existing multimedia operation. */}
 return {messages,policy,relationshipPrompt}
}
