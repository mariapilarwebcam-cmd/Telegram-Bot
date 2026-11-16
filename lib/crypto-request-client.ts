// Browser persistence contains identifiers only; never payment authority.
export interface CryptoPurchaseIntent {
  requestId:string
  type:'gems'|'messages'|'hybrid'
  index:number
  reference?:string
  attempted:boolean
}
type StoragePort=Pick<Storage,'getItem'|'setItem'|'removeItem'>
const prefix=(owner:string)=>`taboo:ton:v1:${owner}:`
export function readCryptoIntent(storage:StoragePort,owner:string):CryptoPurchaseIntent|null {
  const id=storage.getItem(prefix(owner)+'active')
  if(!id)return null
  const text=storage.getItem(prefix(owner)+id)
  if(!text)throw Error('crypto_intent_storage_invalid')
  const value=JSON.parse(text)
  if(value.requestId!==id || !/^[a-zA-Z0-9_-]{16,100}$/.test(id) ||
     !['gems','messages','hybrid'].includes(value.type) || !Number.isSafeInteger(value.index) || value.index<0 ||
     typeof value.attempted!=='boolean' || (value.reference!==undefined && typeof value.reference!=='string')){
    throw Error('crypto_intent_storage_invalid')
  }
  return value
}
export function selectCryptoIntent(storage:StoragePort,owner:string,type:CryptoPurchaseIntent['type'],index:number,
  generate:()=>string=()=>crypto.randomUUID()):CryptoPurchaseIntent {
  const current=readCryptoIntent(storage,owner)
  if(current){
    if(current.type!==type||current.index!==index)throw Error('crypto_other_intent_pending')
    return current
  }
  const value={requestId:generate(),type,index,attempted:false}
  if(!/^[a-zA-Z0-9_-]{16,100}$/.test(value.requestId))throw Error('crypto_intent_id_invalid')
  storage.setItem(prefix(owner)+value.requestId,JSON.stringify(value))
  storage.setItem(prefix(owner)+'active',value.requestId)
  return value
}
export function saveCryptoIntent(storage:StoragePort,owner:string,value:CryptoPurchaseIntent) {
  const previous=storage.getItem(prefix(owner)+value.requestId)
  const saved=previous?JSON.parse(previous):null
  if(saved?.reference && value.reference && saved.reference!==value.reference)throw Error('crypto_intent_reference_conflict')
  storage.setItem(prefix(owner)+value.requestId,JSON.stringify({...value,
    reference:saved?.reference??value.reference,attempted:!!saved?.attempted||value.attempted}))
}
export function finishCryptoIntent(storage:StoragePort,owner:string,reference:string) {
  const current=readCryptoIntent(storage,owner)
  if(current?.reference===reference)storage.removeItem(prefix(owner)+'active')
}
// Explicit new intent only; retain the old record/reference for recovery.
export function archiveCryptoIntent(storage:StoragePort,owner:string) {
  storage.removeItem(prefix(owner)+'active')
}
