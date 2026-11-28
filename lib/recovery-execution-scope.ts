import {AsyncLocalStorage} from 'node:async_hooks'
type Scope={deadline:number;jobs:any[];active:boolean;parent?:Scope}
const scopes=new AsyncLocalStorage<Scope>()
const bypass=new AsyncLocalStorage<boolean>()
const raw=<T>(work:()=>T)=>bypass.run(true,work)
const guardedTransactions=new WeakSet<object>()
export function checkRecoveryTime(scope=scopes.getStore()){
 for(let current=scope;current;current=current.parent)if(!current.active||Date.now()>=current.deadline)throw Error('recovery_deadline_exceeded')
}
export async function assertRecoveryOwnership(db:any,jobs:any[]){
 if(jobs.length===0)return
 const args=jobs.flatMap(j=>[j.name,j.lease_token,j.fence])
 const result=await db.execute({sql:'SELECT count(*) AS n FROM recovery_jobs WHERE lease_until>unixepoch() AND ('+jobs.map(()=>'(name=? AND lease_token=? AND fence=?)').join(' OR ')+')',args})
 if(Number(result.rows[0]?.n)!==jobs.length)throw Error('recovery_ownership_lost')
}
async function live(db:any,scope:Scope){checkRecoveryTime(scope);await raw(()=>assertRecoveryOwnership(db,scope.jobs));checkRecoveryTime(scope)}
export async function withinRecoveryScope<T>(jobs:any[],deadline:number,work:()=>Promise<T>):Promise<T>{
 const scope:Scope={jobs,deadline,active:true,parent:scopes.getStore()};let timer:ReturnType<typeof setTimeout>|undefined
 try{return await scopes.run(scope,()=>Promise.race([work(),new Promise<never>((_,reject)=>{
  timer=setTimeout(()=>{scope.active=false;reject(Error('recovery_deadline_exceeded'))},Math.max(0,deadline-Date.now()))
 })]))}finally{scope.active=false;if(timer)clearTimeout(timer)}
}
// Also used by the existing global observer: imported turso services share the
// lane fence. Outside recovery scopes the original client is unchanged.
export function recoveryGuardedCall(object:any,key:PropertyKey,value:Function,args:any[]):Promise<any>|undefined{
 const scope=scopes.getStore();if(!scope||bypass.getStore()||guardedTransactions.has(object))return undefined
 if(key==='transaction')return raw(async()=>{
  checkRecoveryTime(scope);const tx=await value.apply(object,args)
  try{await live(tx,scope)}catch(e){await tx.rollback().catch(()=>{});tx.close?.();throw e}
  const proxy=new Proxy(tx,{get(target,k){const fn=Reflect.get(target,k);if(typeof fn!=='function')return fn
   if(k==='rollback'||k==='close')return fn.bind(target)
   if(k==='commit')return ()=>raw(async()=>{await live(target,scope);const result=await fn.call(target);checkRecoveryTime(scope);return result})
   if(k==='execute'||k==='batch')return (...a:any[])=>raw(async()=>{await live(target,scope);const result=await fn.apply(target,a);checkRecoveryTime(scope);return result})
   return fn.bind(target)
  }})
  guardedTransactions.add(proxy);return proxy
 })
 if(key==='execute'||key==='batch')return raw(async()=>{
  checkRecoveryTime(scope)
  const statements=key==='batch'?args[0]:[args[0]]
  const writes=statements.some((q:any)=>/\b(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\b/i.test(typeof q==='string'?q:q.sql))
  if(!writes){await live(object,scope);const result=await value.apply(object,args);checkRecoveryTime(scope);return result}
  const tx=await object.transaction('write')
  try{await live(tx,scope);const result=key==='batch'?await tx.batch(...args):await tx.execute(...args);await live(tx,scope);await tx.commit();checkRecoveryTime(scope);return result}
  catch(e){await tx.rollback().catch(()=>{});throw e}finally{tx.close?.()}
 })
 return undefined
}
