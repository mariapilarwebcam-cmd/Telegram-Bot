import { sanitizePhotoTelemetry } from './photo-telemetry'

type Bag = Record<string, any>
const levels = ['fatal','error','warning','info','debug','log']
const ops = ['http.server','http.client','db','db.sql.query','navigation','pageload','ui.click','function']
const modules = new Set(['route.ts','route.js','page.tsx','page.js','layout.tsx','layout.js','ai.ts','ai.js','wiro.ts','wiro.js','posthog.ts','turso.ts','telegram-auth.ts','private-route.ts','chat-operations.ts','multimedia-operations.ts','image-operation-adapter.ts','audio-operation-adapter.ts','gift-photo-worker.ts'])
const errorTypes = ['Error','TypeError','RangeError','ReferenceError','SyntaxError','URIError','AbortError','TimeoutError']
const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
function trace(input: Bag): Bag {
  const out: Bag = {}
  for (const key of ['trace_id','span_id','parent_span_id']) {
    if (typeof input?.[key] === 'string' && (key==='trace_id' ? /^[a-f0-9]{32}$/i : /^[a-f0-9]{16}$/i).test(input[key])) out[key] = input[key]
  }
  if (ops.includes(input?.op)) out.op = input.op
  return out
}
function metrics(input: Bag): Bag {
  const out: Bag = {}
  for (const key of ['cost','duration_ms','retry_count','status_code']) if (finite(input?.[key]) && input[key]>=0) out[key]=input[key]
  if (['pool','generated','r2_static'].includes(input?.source)) out.source=input.source
  return out
}
export function minimizeSentryEvent<T>(input: T): T | null {
  const clean = sanitizePhotoTelemetry(input) as Bag | null
  if (!clean || typeof clean !== 'object' || Array.isArray(clean)) return null
  const out: Bag = {}
  if (typeof clean.event_id==='string' && /^[a-f0-9]{32}$/i.test(clean.event_id)) out.event_id=clean.event_id
  for (const key of ['timestamp','start_timestamp']) if (finite(clean[key])) out[key]=clean[key]
  if (levels.includes(clean.level)) out.level=clean.level
  if (['javascript','node'].includes(clean.platform)) out.platform=clean.platform
  if (['production','development','test'].includes(clean.environment)) out.environment=clean.environment
  if (typeof clean.release==='string' && /^[a-f0-9]{40}$/i.test(clean.release)) out.release=clean.release
  if (clean.type === 'transaction') { out.type='transaction'; out.transaction='application.transaction' }
  if (clean.contexts?.trace) out.contexts={trace:trace(clean.contexts.trace)}
  if (clean.exception?.values && Array.isArray(clean.exception.values)) out.exception={values:clean.exception.values.slice(0,8).map((e:Bag)=>({
    type:errorTypes.includes(e?.type)?e.type:'Error', value:'technical_error',
    ...(Array.isArray(e?.stacktrace?.frames)?{stacktrace:{frames:e.stacktrace.frames.slice(-40).map((f:Bag)=>{
      const frame:Bag={}
      if (Number.isSafeInteger(f?.lineno) && f.lineno>=0) frame.lineno=f.lineno
      if (Number.isSafeInteger(f?.colno) && f.colno>=0) frame.colno=f.colno
      if (typeof f?.in_app==='boolean') frame.in_app=f.in_app
      // Application module basenames only; no URLs, source context or local user paths.
      const name=typeof f?.filename==='string'?f.filename.split('/').pop():''
      if (name && modules.has(name)) frame.filename=name
      return frame
    })}}:{})
  }))}
  if (Array.isArray(clean.breadcrumbs)) out.breadcrumbs=clean.breadcrumbs.slice(-20).map(minimizeSentryBreadcrumb).filter(Boolean)
  if (Array.isArray(clean.spans)) out.spans=clean.spans.slice(0,100).map(minimizeSentrySpan).filter(Boolean)
  // No request, user, message, logentry, arbitrary tags, contexts or exception text.
  const extra=metrics(clean.extra)
  if (Object.keys(extra).length) out.extra=extra
  return out as T
}
export function minimizeSentryBreadcrumb<T>(input:T): T | null {
  const clean=sanitizePhotoTelemetry(input) as Bag | null
  if (!clean || !['http','fetch','navigation','ui.click','console'].includes(clean.category)) return null
  const out:Bag={category:clean.category}
  if (levels.includes(clean.level)) out.level=clean.level
  if (finite(clean.timestamp)) out.timestamp=clean.timestamp
  out.data=metrics(clean.data)
  return out as T
}
export function minimizeSentrySpan<T>(input:T): T | null {
  const clean=sanitizePhotoTelemetry(input) as Bag | null
  if(!clean || typeof clean!=='object')return null
  const out:Bag=trace(clean)
  for(const key of ['start_timestamp','timestamp'])if(finite(clean[key]))out[key]=clean[key]
  out.data=metrics(clean.data)
  return out as T
}
