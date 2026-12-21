import { randomUUID } from 'node:crypto'
import { createOperationBudget } from '@/lib/operation-budget'
import { assertImageGenerationAttempt } from '@/lib/image-provider'
import type { ImageGenerationAttempt } from '@/lib/image-provider'

export type ImageOperationOptions = Readonly<{ deadlineAt?: number; signal?: AbortSignal }>
type Environment = Readonly<Record<string, string | undefined>>

function fail(code: string): never { throw new Error(code) }

function httpsUrl(value: string): URL {
  let url: URL
  try { url = new URL(value) } catch { return fail('runware_invalid_url') }
  if (!value || value.length > 4096 || /\s/.test(value) || url.protocol !== 'https:' ||
      url.username || url.password || url.hash || url.port || !url.hostname.includes('.') ||
      /^[\d.]+$/.test(url.hostname) || /\.(local|internal|localhost)$/.test(url.hostname)) fail('runware_invalid_url')
  return url
}

async function readResponse(response: Response): Promise<unknown> {
  if (!response.body) fail('runware_invalid_response')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > 65_536) { await reader.cancel(); fail('runware_response_too_large') }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { return fail('runware_invalid_response') }
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

const definitiveRunwareRejections = new Set(['invalidReferenceImagesCount', 'serviceOverloaded'])

export type RunwareImageTaskResult =
  | { kind: 'unconfirmed' }
  | { kind: 'image'; imageUrl: string }
  | { kind: 'rejected'; code: string }

// getTaskDetails only reads the original sync submission. Reusing its UUID in
// imageInference is unsafe: the provider bills a second synchronous submission.
export async function lookupRunwareImageTask(taskUUID: string, signal: AbortSignal): Promise<RunwareImageTaskResult> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(taskUUID)) return { kind: 'unconfirmed' }
  const apiKey = process.env.RUNWARE_API_KEY?.trim()
  if (!apiKey || /\s/.test(apiKey)) return { kind: 'unconfirmed' }
  try {
    const reply = await fetch('https://api.runware.ai/v1', {
      method: 'POST', redirect: 'error', cache: 'no-store', signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify([{ taskType: 'getTaskDetails', taskUUID }]),
    })
    if (!reply.ok) { await reply.body?.cancel(); return { kind: 'unconfirmed' } }
    const body = await readResponse(reply)
    signal.throwIfAborted()
    if (!record(body) || body.error !== undefined || !Array.isArray(body.data) || body.data.length !== 1 ||
        (body.errors !== undefined && (!Array.isArray(body.errors) || body.errors.length !== 0))) return { kind: 'unconfirmed' }
    const [task] = body.data
    if (!record(task) || task.taskType !== 'getTaskDetails' || task.taskUUID !== taskUUID ||
        !Array.isArray(task.request) || task.request.length !== 1 || !record(task.response)) return { kind: 'unconfirmed' }
    const [original] = task.request
    if (!record(original) || original.taskType !== 'imageInference' || original.taskUUID !== taskUUID ||
        original.model !== 'runware:z-image@turbo' || original.deliveryMethod !== 'sync' ||
        original.numberResults !== 1) return { kind: 'unconfirmed' }
    const { data, errors, error } = task.response
    if (error !== undefined) return { kind: 'unconfirmed' }
    if (Array.isArray(errors) && errors.length === 1 && (data === undefined || (Array.isArray(data) && data.length === 0))) {
      const [failure] = errors
      if (record(failure) && failure.taskUUID === taskUUID && typeof failure.code === 'string' &&
          definitiveRunwareRejections.has(failure.code)) return { kind: 'rejected', code: failure.code }
    }
    if (!Array.isArray(data) || data.length !== 1 ||
        (errors !== undefined && (!Array.isArray(errors) || errors.length !== 0))) return { kind: 'unconfirmed' }
    const [image] = data
    if (!record(image) || image.taskType !== 'imageInference' || image.taskUUID !== taskUUID ||
        typeof image.imageURL !== 'string' || image.NSFWContent === true ||
        (image.status !== undefined && image.status !== 'success')) return { kind: 'unconfirmed' }
    const url = httpsUrl(image.imageURL)
    return url.hostname === 'im.runware.ai' ? { kind: 'image', imageUrl: url.href } : { kind: 'unconfirmed' }
  } catch {
    return { kind: 'unconfirmed' }
  }
}

// Retired compatibility entry point; never constructs an SDXL request.
export function createRunwareClient(_options?: ImageOperationOptions, _env?: Environment): never {
  return fail('runware_sdxl_retired')
}

// Shared single-attempt transport. Only backend adapters construct payloads.
export function createRunwareInference(options: ImageOperationOptions = {}, env: Environment = process.env) {
  const apiKey = env.RUNWARE_API_KEY?.trim()
  if (!apiKey || /\s/.test(apiKey)) fail('runware_api_key_missing_or_invalid')
  const { deadlineAt, signal } = options
  if (deadlineAt !== undefined && !Number.isFinite(deadlineAt)) fail('invalid_operation_deadline')
  return async (payload: Readonly<Record<string, unknown>>, attempt?: ImageGenerationAttempt): Promise<string> => {
      if (payload.model !== 'runware:z-image@turbo' || payload.ipAdapters !== undefined) fail('runware_model_not_reviewed')
      assertImageGenerationAttempt(attempt)
      const budget = createOperationBudget(Math.min(deadlineAt ?? Infinity, Date.now() + 90_000), signal)
      let cancelledBeforeDispatch = false
      try {
        budget.check()
        const taskUUID = attempt?.attemptId ?? randomUUID()
        const requestBody = JSON.stringify([{
          ...payload,
          taskType: 'imageInference', taskUUID,
          numberResults: 1, deliveryMethod: 'sync', outputType: 'URL', outputFormat: 'WEBP',
        }])
        if (attempt?.onReference) await attempt.onReference(taskUUID)
        try {
          budget.check()
        } catch (error) {
          cancelledBeforeDispatch = true
          if (attempt?.onReference) await attempt.onNotSent?.(taskUUID)
          throw error
        }
        attempt?.onTransportStage?.('http_attempted')
        const response = await fetch('https://api.runware.ai/v1', {
          method: 'POST', redirect: 'error', cache: 'no-store', signal: budget.signal,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: requestBody,
        })
        attempt?.onTransportStage?.('http_response')
        budget.check()
        if (!response.ok) {
          try { console.warn?.('[image-provider-http]', { provider:'runware', status:response.status }) } catch { /* Keep the provider outcome intact. */ }
          await response.body?.cancel()
          fail('runware_http_error')
        }
        const body = await readResponse(response)
        budget.check()
        if (!record(body) || body.error !== undefined || (body.errors !== undefined &&
            (!Array.isArray(body.errors) || body.errors.length !== 0))) fail('runware_provider_error')
        if (!Array.isArray(body.data) || body.data.length !== 1) fail('runware_invalid_response')
        const result: unknown = body.data[0]
        if (!record(result) || result.taskType !== 'imageInference' || result.taskUUID !== taskUUID ||
            typeof result.imageURL !== 'string' ||
            (result.status !== undefined && result.status !== 'success')) fail('runware_invalid_response')
        if (result.NSFWContent === true) fail('runware_unsafe_output')
        const output = httpsUrl(result.imageURL)
        if (output.hostname !== 'im.runware.ai') fail('runware_invalid_output_url')
        return output.href
      } catch (error) {
        if (cancelledBeforeDispatch || error instanceof Error && /^(runware_|operation_deadline_exceeded$)/.test(error.message)) throw error
        fail(budget.signal.aborted ? 'operation_deadline_exceeded' : 'runware_transport_error')
      } finally { budget.dispose() }
  }
}

export async function generateRunwareImage(
  prompt: string,
  seedImageUrl: string,
  level: number,
  options?: ImageOperationOptions
): Promise<string> {
  return fail('runware_sdxl_retired')
}
