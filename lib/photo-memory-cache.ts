import { parsePhotoReference } from '@/lib/photo-contracts'
import { downloadAuthorizedPhotoContent, prepareAuthorizedPhoto, PhotoSend } from '@/lib/photo-playback'

export const PHOTO_MEMORY_LIMITS={objects:32,bytes:32*1024*1024,pending:2,imageBytes:16*1024*1024} as const
export type PhotoLoadIssue='download'|'limit'
type Entry={reference:string;controller:AbortController;blob?:Blob;url?:string;visible:boolean;issue?:PhotoLoadIssue;revision:number;jobRevision?:number;completedRevision?:number;job?:Promise<void>}
type Consumer={references:Set<string>;limited:Set<string>;notify:(photos:Record<string,string>,issues:Record<string,PhotoLoadIssue>)=>void}
type Options={send:PhotoSend;direct?:PhotoSend;createURL?:(blob:Blob)=>string;revokeURL?:(url:string)=>void;onLimit?:(reference:string,reason:'objects'|'bytes')=>void}
export type PhotoMemoryCache=ReturnType<typeof createPhotoMemoryCache>
/** Explicitly owned by one authenticated view. Never a process/module singleton or persistent cache. */
export function createPhotoMemoryCache(options:Options){
 const entries=new Map<string,Entry>(),consumers=new Set<Consumer>()
 const queue:Array<{entry:Entry;run:()=>Promise<Blob>;resolve:(blob:Blob)=>void;reject:(e:Error)=>void}>=[]
 const createURL=options.createURL??(blob=>URL.createObjectURL(blob)),revokeURL=options.revokeURL??(url=>URL.revokeObjectURL(url))
 let disposed=false,retainedBytes=0,reservedBytes=0,active=0
 const isCurrent=(entry:Entry)=>!disposed&&entries.get(entry.reference)===entry&&!entry.controller.signal.aborted
 function photos(c:Consumer){const out:Record<string,string>={};for(const ref of c.references){const e=entries.get(ref);if(e?.visible&&e.url)out[ref]=e.url}return out}
 function notify(){
  for(const c of consumers){
   const issues:Record<string,PhotoLoadIssue>={}
   for(const ref of c.references){
    const issue=c.limited.has(ref)?'limit':entries.get(ref)?.issue
    if(issue)issues[ref]=issue
   }
   c.notify(photos(c),issues)
  }
 }
 function dropBytes(e:Entry){if(e.url)revokeURL(e.url);if(e.blob)retainedBytes-=e.blob.size;e.url=undefined;e.blob=undefined;e.visible=false}
 function remove(e:Entry){entries.delete(e.reference);e.controller.abort();dropBytes(e)}
 function pump(){
  for(let i=0;i<queue.length&&active<PHOTO_MEMORY_LIMITS.pending;){
   const q=queue[i]
   if(!isCurrent(q.entry)){queue.splice(i,1);q.reject(Error('photo_cancelled'));continue}
   if(retainedBytes+reservedBytes+PHOTO_MEMORY_LIMITS.imageBytes>PHOTO_MEMORY_LIMITS.bytes){
    if(active){i++;continue}
    queue.splice(i,1);options.onLimit?.(q.entry.reference,'bytes');q.reject(Error('photo_memory_limit'));continue
   }
   queue.splice(i,1);active++;reservedBytes+=PHOTO_MEMORY_LIMITS.imageBytes
   void (async()=>{
    try{
     const blob=await q.run()
     if(!isCurrent(q.entry))throw Error('photo_cancelled')
     if(blob.size>PHOTO_MEMORY_LIMITS.imageBytes)throw Error('photo_too_large')
     // Transfer a pending reservation into retained bytes before permitting another download.
     q.entry.blob=blob;retainedBytes+=blob.size
     q.resolve(blob)
    }catch{q.reject(Error('photo_unavailable'))}
    finally{active--;reservedBytes-=PHOTO_MEMORY_LIMITS.imageBytes;pump()}
   })()
  }
 }
 function download(entry:Entry,run:()=>Promise<Blob>){return new Promise<Blob>((resolve,reject)=>{queue.push({entry,run,resolve,reject});pump()})}
 function refresh(entry:Entry,canonicalRetry=false):Promise<void>{
  if(entry.job){
   if(entry.jobRevision===entry.revision)return entry.job
   // Join the payload already in flight, but never inherit its earlier authorization.
   return entry.job.then(()=>{if(isCurrent(entry)&&entry.completedRevision!==entry.revision)return refresh(entry,canonicalRetry)})
  }
  const revision=entry.revision;entry.jobRevision=revision
  entry.visible=false;entry.issue=undefined;notify()
  const job=(async()=>{
   try{
    const prepared=canonicalRetry?{
     canReuse:false,download:()=>downloadAuthorizedPhotoContent(entry.reference,options.send,entry.controller.signal),
    }:await prepareAuthorizedPhoto(entry.reference,options.send,entry.controller.signal,options.direct)
    if(!isCurrent(entry)||entry.revision!==revision)return
    if(!entry.blob||!prepared.canReuse){
     dropBytes(entry)
     await download(entry,()=>prepared.download())
     if(!isCurrent(entry))return
    }
    if(!isCurrent(entry)||entry.revision!==revision)return
    if(!entry.url&&entry.blob)entry.url=createURL(entry.blob)
    entry.visible=true;notify()
   }catch(error){
    if(isCurrent(entry)&&entry.revision===revision){
     dropBytes(entry)
     entry.issue=error instanceof Error&&error.message==='photo_memory_limit'?'limit':'download'
     notify()
    }
   }finally{entry.completedRevision=revision}
  })()
  entry.job=job
  void job.finally(()=>{if(entry.job===job)entry.job=undefined})
  return job
 }
 function wanted(ref:string){return [...consumers].some(c=>c.references.has(ref))}
 function prune(){for(const e of entries.values())if(!wanted(e.reference))remove(e);pump()}
 return {
  consumer(onChange:Consumer['notify']){
   if(disposed)throw Error('photo_context_disposed')
   const c:Consumer={references:new Set(),limited:new Set(),notify:onChange};consumers.add(c);let closed=false
   const pending=new Map<string,Promise<void>>()
   return {
    retain(references:Iterable<string>){
     if(closed||disposed)return
     c.references=new Set([...references].filter(ref=>parsePhotoReference(ref)!==null));c.limited.clear();prune()
     for(const ref of c.references){const e=entries.get(ref);if(e){e.revision++;e.visible=false;e.issue=undefined}}
     notify()
    },
    async reconcile(references:Iterable<string>){
     if(closed||disposed)return
     const refs=new Set([...references].filter(ref=>parsePhotoReference(ref)!==null))
     c.references=refs;c.limited.clear();prune()
     const jobs:Promise<void>[]=[]
     for(const ref of refs){
      let entry=entries.get(ref)
      if(!entry){
       if(entries.size>=PHOTO_MEMORY_LIMITS.objects){c.limited.add(ref);options.onLimit?.(ref,'objects');continue}
       entry={reference:ref,controller:new AbortController(),visible:false,revision:0};entries.set(ref,entry)
      }
      // A second round by this consumer invalidates its previous permission check.
      // A different consumer joining the same round still shares the legitimate pending work.
      if(pending.has(ref)){entry.revision++;entry.visible=false}
      const job=refresh(entry);pending.set(ref,job)
      jobs.push(job.finally(()=>{if(pending.get(ref)===job)pending.delete(ref)}))
     }
     notify()
     await Promise.all(jobs)
    },
    retry(reference:string){
     const entry=entries.get(reference)
     if(closed||!c.references.has(reference)||!entry||entry.issue!=='download')return
     entry.revision++
     return refresh(entry,true)
    },
    imageFailed(reference:string,url:string){
     const entry=entries.get(reference)
     if(closed||!c.references.has(reference)||!entry?.visible||entry.url!==url)return
     dropBytes(entry);entry.issue='download';notify()
    },
    close(){if(closed)return;closed=true;consumers.delete(c);c.references.clear();c.notify({},{});prune();notify()}
   }
  },
  invalidate(){for(const e of [...entries.values()])remove(e);for(const c of consumers)c.limited.clear();notify();pump()},
  dispose(){if(disposed)return;disposed=true;for(const e of [...entries.values()])remove(e);notify();consumers.clear();pump()},
  stats(){return {objects:entries.size,retainedBytes,reservedBytes,pending:active,queued:queue.length,disposed}}
 }
}
