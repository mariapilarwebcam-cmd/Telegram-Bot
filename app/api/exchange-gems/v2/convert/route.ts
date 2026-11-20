import {withPrivateRoute} from '@/lib/private-route'
import {authenticateTelegramRequest} from '@/lib/telegram-auth'
import {db} from '@/lib/turso'
import {convertGems,recoverGemExchange} from '@/lib/gem-exchange-operations'
async function post(request:Request){
 const auth=await authenticateTelegramRequest(request)
 if(auth.ok===false)return Response.json({error:auth.error},{status:auth.status})
 try{const b=await request.json();return Response.json(await convertGems(db,auth.telegramId,b.request_id,b.gems))}
 catch(e){const code=e instanceof Error?e.message:'';const status=code==='invalid_operation_input'||code==='insufficient_gems'?400:code==='exchange_intent_conflict'?409:503
 return Response.json({error:status===503?(code==='exchange_commit_uncertain'?code:'exchange_unavailable'):code,protocol:'exchange_v2'},{status})}
}
export const POST=withPrivateRoute('write',post)
