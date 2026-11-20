import {withPrivateRoute} from '@/lib/private-route'
import {authenticateTelegramRequest} from '@/lib/telegram-auth'
import {db} from '@/lib/turso'
import {convertGems,recoverGemExchange} from '@/lib/gem-exchange-operations'
async function post(request:Request){
 const auth=await authenticateTelegramRequest(request)
 if(auth.ok===false)return Response.json({error:auth.error},{status:auth.status})
 try{const b=await request.json();const found=await recoverGemExchange(db,auth.telegramId,b.request_id)
 return found?Response.json(found.result):Response.json({error:'exchange_operation_not_found',protocol:'exchange_v2'},{status:404})}
 catch(e){const invalid=e instanceof Error&&e.message==='invalid_operation_input';return Response.json({error:invalid?'invalid_operation_input':'exchange_recovery_unavailable',protocol:'exchange_v2'},{status:invalid?400:503})}
}
export const POST=withPrivateRoute('recovery',post)
