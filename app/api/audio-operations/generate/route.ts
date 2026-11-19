import { withPrivateRoute,forwardPrivateRequest } from '@/lib/private-route'
import { NextResponse } from 'next/server'
import { authenticateTelegramRequest } from '@/lib/telegram-auth'
import { POST as generateAudio } from '@/app/api/generate-audio/route'
export const runtime = 'nodejs'
export const maxDuration = 60

// New clients only use this entry point. Old servers return 404 instead of
// ignoring token-only intent flags on the legacy economic endpoint.
async function bl12_POST(request: Request) {
  try {
    const auth = await authenticateTelegramRequest(request)
    if (auth.ok === false) return NextResponse.json({error:auth.error},{status:auth.status})
    const body = await request.json().catch(()=>null)
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
      (body.audio_token_only !== undefined && typeof body.audio_token_only !== 'boolean')) {
      return NextResponse.json({error:'invalid_operation_input'},{status:400})
    }
    const headers = new Headers(request.headers)
    headers.set('x-telegram-id-validated',auth.telegramId)
    const result = await generateAudio(forwardPrivateRequest(request,{method:'POST',headers,body:JSON.stringify(body)}))
    result.headers.set('Cache-Control','no-store')
    return result
  } catch {
    return NextResponse.json({error:'audio_generation_failed'},{status:500,headers:{'Cache-Control':'no-store'}})
  }
}

export const POST=withPrivateRoute('audio',bl12_POST)
