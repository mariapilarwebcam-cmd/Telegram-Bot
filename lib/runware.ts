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
      try {
        budget.check()
        const taskUUID = attempt?.attemptId ?? randomUUID()
        // Persist the submitted correlation before HTTP; this is not proof of provider acceptance.
        if (attempt?.onReference) {
          await attempt.onReference(taskUUID)
          budget.check()
        }
        const response = await fetch('https://api.runware.ai/v1', {
          method: 'POST', redirect: 'error', cache: 'no-store', signal: budget.signal,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify([{
            ...payload,
            taskType: 'imageInference', taskUUID,
            numberResults: 1, deliveryMethod: 'sync', outputType: 'URL', outputFormat: 'WEBP',
          }]),
        })
        budget.check()
        if (!response.ok) { await response.body?.cancel(); fail('runware_http_error') }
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
        if (error instanceof Error && /^(runware_|operation_deadline_exceeded$)/.test(error.message)) throw error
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
