import type {InventoryOperationTx} from './inventory-operations'
import {effectiveConversationStyle,type ConversationStyle} from './conversation-style'

export async function readPhotoConversationStyle(db:InventoryOperationTx,userId:string):Promise<ConversationStyle>{
 // Reading the row also works before 039, when the style column is absent.
 const row=(await db.execute({sql:'SELECT * FROM users WHERE telegram_id=?',args:[userId]})).rows[0]
 return row?.conversation_style===undefined?'immersive':effectiveConversationStyle(row.conversation_style)
}
