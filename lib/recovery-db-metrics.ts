import {recoveryGuardedCall} from './recovery-execution-scope'
import {AsyncLocalStorage} from 'node:async_hooks'
export type RecoveryMetrics={queries:number;writeStatements:number;rowsAffected:number;transactions:number}
const context=new AsyncLocalStorage<RecoveryMetrics>()
const observed=new WeakSet<object>()
export async function measureRecovery<T>(work:()=>Promise<T>){
 const metrics:RecoveryMetrics={queries:0,writeStatements:0,rowsAffected:0,transactions:0}
 const value=await context.run(metrics,work);return {value,metrics}
}
/** Observe only recovery scopes. No SQL, arguments, credentials or rows are retained. */
export function observeRecoveryDB<T extends object>(target:T):T{
 if(observed.has(target))return target
 const proxy=new Proxy(target,{get(object,key){
  const value=Reflect.get(object,key)
  if(typeof value!=='function')return value
  if(key==='transaction')return async(...args:any[])=>{
   const m=context.getStore();if(m)m.transactions++
   return observeRecoveryDB(await (recoveryGuardedCall(object,key,value,args)??value.apply(object,args)))
  }
  if(key==='execute'||key==='batch')return async(...args:any[])=>{
   const m=context.getStore()
   const statements=key==='batch'&&Array.isArray(args[0])?args[0]:[args[0]]
   if(m)for(const q of statements){m.queries++;const sql=typeof q==='string'?q:q?.sql??'';if(/\b(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(sql))m.writeStatements++}
   const result=await (recoveryGuardedCall(object,key,value,args)??value.apply(object,args))
   if(m)for(const r of Array.isArray(result)?result:[result])m.rowsAffected+=Number(r?.rowsAffected??0)
   return result
  }
  return value.bind(object)
 }})
 observed.add(proxy);return proxy
}
