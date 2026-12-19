import {randomUUID} from 'node:crypto'
import {atomic,ddlHash,one,query,type DB} from './operational-recovery-schema'
import {redactSource,readMemory,suppressed,type SQL,type State} from './narrative-memory'
import {applySemanticLearning,type LearningReceipt} from './narrative-learning'
import {semanticSpans,type SemanticSpan} from './conversation-semantic-spans'
import {parseLearningDelta} from './narrative-learning-protocol'
import {type EconomicProfile} from './chat-resource-policy'

type Mode='compare'|'active'
type Job={operation_id:string;source_id:number;admitted_order:number;epoch:string;profile:EconomicProfile;mode:Mode;lease:string;attempts:number}
type Extract=(input:readonly {kind:string;quote:string}[],deadline:number)=>Promise<unknown>
const tableDDL=`CREATE TABLE conversation_learning_jobs (
 operation_id TEXT PRIMARY KEY REFERENCES conversation_projection_admissions(operation_id),
 source_id INTEGER NOT NULL CHECK(source_id>0),
 admitted_order INTEGER NOT NULL CHECK(admitted_order>0),
 epoch TEXT NOT NULL CHECK(length(epoch)=32),
 profile TEXT NOT NULL CHECK(profile IN('recurring_free','new_free','occasional','habitual','vip')),
 mode TEXT NOT NULL CHECK(mode IN('compare','active')),
 priority INTEGER NOT NULL CHECK(priority BETWEEN 1 AND 3),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','compared','applied','rejected','stale','exhausted')),
 created_at INTEGER NOT NULL DEFAULT (unixepoch()),
 finished_at INTEGER,
 next_at INTEGER NOT NULL DEFAULT 0,
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 4),
 lease TEXT,
 seen INTEGER NOT NULL DEFAULT 0,
 verified INTEGER NOT NULL DEFAULT 0,
 legacy INTEGER NOT NULL DEFAULT 0,
 overlap INTEGER NOT NULL DEFAULT 0,
 promoted INTEGER NOT NULL DEFAULT 0
)`
const indexDDL=`CREATE INDEX conversation_learning_due ON conversation_learning_jobs(status,next_at,priority DESC,source_id)`
const due="status='pending' AND next_at<=unixepoch()"
const maxAttempts=4

export async function conversationLearningMode(db:SQL):Promise<Mode|undefined>{
 const configured=process.env.CONVERSATION_SEMANTIC_LEARNING
 if(configured!=='compare'&&configured!=='active')return
 const {rows}=await query(db,"SELECT name,sql FROM sqlite_schema WHERE name IN('conversation_learning_jobs','conversation_learning_due')")
 const schema=new Map(rows.map((row:any)=>[row.name,String(row.sql)]))
 if(ddlHash(String(schema.get('conversation_learning_jobs')))===ddlHash(tableDDL)&&
    ddlHash(String(schema.get('conversation_learning_due')))===ddlHash(indexDDL))return configured
}

export async function enqueueConversationLearning(db:SQL,state:State,job:{operation:string;source:number;order:number;text:string;profile:EconomicProfile;mode:Mode}){
 const spans=semanticSpans(job.text).filter(span=>!suppressed(state,span.text,span.key,job.source))
 if(spans.length===0)return
 await query(db,`INSERT INTO conversation_learning_jobs(operation_id,source_id,admitted_order,epoch,profile,mode,priority)
 VALUES(?,?,?,?,?,?,?) ON CONFLICT(operation_id) DO NOTHING`,
 [job.operation,job.source,job.order,state.epoch,job.profile,job.mode,Math.max(...spans.map(span=>span.priority))])
}

export async function conversationLearningDue(db:SQL){
 const mode=await conversationLearningMode(db)
 if(!mode)return
 return `SELECT 1 FROM conversation_learning_jobs WHERE ${due}${mode==='compare'?" AND mode='compare'":''}`
}

async function sourceForJob(db:SQL,job:Job){
 const turn=await one(db,`SELECT o.user_id,o.character_id,h.content,o.metadata_json FROM chat_operations o
 JOIN conversation_projection_admissions a ON a.operation_id=o.id
 JOIN conversation_history h ON h.id=o.user_message_id AND h.telegram_id=o.user_id AND h.character_id=o.character_id AND h.role='user'
 JOIN conversation_history r ON r.id=o.assistant_message_id AND r.telegram_id=o.user_id AND r.character_id=o.character_id AND r.role='assistant'
 WHERE o.id=? AND o.status='published' AND o.message=h.content AND o.response_text=r.content AND h.id=?
 AND a.admitted_order=? AND a.epoch=? AND a.disposition='applied'`,[job.operation_id,job.source_id,job.admitted_order,job.epoch])
 if(!turn)return
 const state=await readMemory(db,String(turn.user_id),Number(turn.character_id))
 if(!state?.enabled||state.memory.paused||state.epoch!==job.epoch)return
 const source=redactSource(state,job.source_id,String(turn.content))
 if(source.excluded||source.redacted.length)return
 const spans=semanticSpans(source.text).filter(span=>!suppressed(state,span.text,span.key,job.source_id))
 if(spans.length)return {state,spans,metadata:turn.metadata_json}
}

function checkedSelection(value:unknown,spans:readonly SemanticSpan[]){
 if(!Array.isArray(value)||value.length>spans.length||new Set(value).size!==value.length||
    !value.every(index=>Number.isInteger(index)&&index>=0&&index<spans.length))return undefined
 return (value as number[]).slice().sort((a,b)=>spans[a].start-spans[b].start||a-b).map(index=>spans[index])
}

function legacyComparison(raw:string,epoch:string,spans:readonly SemanticSpan[]){
 let receipt:LearningReceipt|undefined
 try{receipt=JSON.parse(raw??'{}').learning}catch{/* Old metadata can be absent or malformed. */}
 if(receipt?.epoch!==epoch||receipt.status!=='complete'||!parseLearningDelta(receipt.delta))return []
 const current=receipt.map?.indexOf(0)
 return (receipt.delta?.ops??[]).filter(op=>op[0]===current).map(([,start,end,kind])=>({start,end,kind}))
    .filter(span=>spans.some(candidate=>span.start===candidate.start&&span.end===candidate.end&&span.kind===candidate.kind))
}

export async function runConversationLearning(db:DB,extract:Extract,deadline:number){
 const mode=await conversationLearningMode(db)
 if(!mode)return {processed:0}
 let processed=0
 // Select a bounded batch after economic lanes. Deferred older sources do not block newer sources.
 for(let index=0;index<3&&Date.now()+1200<deadline;index++){
  const job=await atomic<Job|undefined>(db,async tx=>{
   const next=await one(tx,`SELECT * FROM conversation_learning_jobs WHERE ${due} AND (mode='compare' OR ?='active')
    ORDER BY CASE WHEN created_at<=unixepoch()-600 THEN 4 ELSE priority END DESC,source_id LIMIT 1`,[mode])
   if(!next)return
   if(Number(next.attempts)>=maxAttempts){
    await query(tx,"UPDATE conversation_learning_jobs SET status='exhausted',finished_at=unixepoch(),lease=NULL WHERE operation_id=?",[next.operation_id])
    return
   }
   return one(tx,`UPDATE conversation_learning_jobs SET attempts=attempts+1,lease=?,next_at=unixepoch()+60
    WHERE operation_id=? AND ${due} RETURNING *`,[randomUUID(),next.operation_id])
  })
  if(!job)break
  const initial=await sourceForJob(db,job)
  let selection:unknown
  try{if(initial)selection=await extract(initial.spans.map(span=>({kind:span.kind,quote:span.text})),deadline)}
  catch{
   await query(db,`UPDATE conversation_learning_jobs SET next_at=unixepoch()+?,lease=NULL,
    status=CASE WHEN attempts>=? THEN 'exhausted' ELSE status END,
    finished_at=CASE WHEN attempts>=? THEN unixepoch() ELSE NULL END
    WHERE operation_id=? AND lease=?`,[60*2**Number(job.attempts),maxAttempts,maxAttempts,job.operation_id,job.lease])
   processed++
   continue
  }
  await atomic(db,async tx=>{
   const lease=await one(tx,"SELECT 1 FROM conversation_learning_jobs WHERE operation_id=? AND lease=? AND status='pending'",[job.operation_id,job.lease])
   if(!lease)return
   const source=initial&&await sourceForJob(tx,job)
   const same=initial&&source&&JSON.stringify(source.spans)===JSON.stringify(initial.spans)
   const selected=same&&source?checkedSelection(selection,source.spans):undefined
   const legacy=source?legacyComparison(source.metadata,job.epoch,source.spans):[]
   const overlap=selected?.filter(span=>legacy.some(old=>span.start===old.start&&span.end===old.end&&span.kind===old.kind)).length??0
   const promoted=selected&&source&&mode==='active'&&job.mode==='active'
    ?await applySemanticLearning(tx,source.state,job.source_id,job.profile,selected):0
   const status=!same?'stale':!selected?'rejected':job.mode==='compare'?'compared':'applied'
   await query(tx,`UPDATE conversation_learning_jobs SET status=?,finished_at=unixepoch(),lease=NULL,seen=?,verified=?,legacy=?,overlap=?,promoted=?
    WHERE operation_id=? AND lease=?`,[status,source?.spans.length??0,selected?.length??0,legacy.length,overlap,promoted,job.operation_id,job.lease])
  })
  processed++
 }
 return {processed}
}

export async function conversationLearningHealth(db:SQL){
 if(!await conversationLearningMode(db))return undefined
 const counts=await one(db,`SELECT COUNT(*) AS candidates,SUM(seen) AS seen,SUM(verified) AS verified,
  SUM(legacy) AS legacy,SUM(overlap) AS overlap,SUM(promoted) AS promoted,
  COUNT(CASE WHEN status='pending' THEN 1 END) AS pending,
  COUNT(CASE WHEN status='exhausted' THEN 1 END) AS exhausted,
  COALESCE(MAX(CASE WHEN status='pending' THEN unixepoch()-created_at END),0) AS oldest_seconds
  FROM conversation_learning_jobs`)
 const delay=await one(db,`SELECT finished_at-created_at AS seconds FROM conversation_learning_jobs WHERE finished_at IS NOT NULL
  ORDER BY seconds LIMIT 1 OFFSET (SELECT MAX(0,(COUNT(*)*95+99)/100-1) FROM conversation_learning_jobs WHERE finished_at IS NOT NULL)`)
 return {...counts,p95_seconds:delay?.seconds??null,age_alert:Number(counts.oldest_seconds)>=1800}
}

/** Operator-only recovery for a candidate whose four automated attempts were exhausted.
 * The source, consent generation, admission and evidence are revalidated by the next run. */
export async function requeueExhaustedConversationLearning(db:SQL,operationId:string){
 const result=await db.execute({sql:`UPDATE conversation_learning_jobs
  SET status='pending',attempts=0,next_at=0,lease=NULL,finished_at=NULL,seen=0,verified=0,legacy=0,overlap=0,promoted=0
  WHERE operation_id=? AND status='exhausted'`,args:[operationId]})
 return Number(result.rowsAffected??0)===1
}
