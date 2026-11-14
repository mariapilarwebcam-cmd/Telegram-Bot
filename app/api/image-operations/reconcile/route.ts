import { NextResponse } from 'next/server'
import { authenticateTelegramRequest } from '@/lib/telegram-auth'
import { reconcileTokenImageOperation } from '@/lib/inventory-operations-http'

export const runtime = 'nodejs'

function reply(body: unknown, status: number) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

// This endpoint can only reconcile an existing operation. It never dispatches generation.
export async function POST(request: Request) {
  try {
    // Validate the signed Telegram identity directly; never trust caller-supplied IDs.
    const authentication = await authenticateTelegramRequest(request)
    if (authentication.ok === false) return reply({ error: authentication.error }, authentication.status)

    const body = await request.json().catch(() => null)
    const requestId = body?.request_id
    const characterId = body?.character_id
    if (typeof requestId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId.trim()) ||
        !Number.isSafeInteger(characterId) || characterId <= 0) {
      return reply({ error: 'invalid_operation_input' }, 400)
    }

    const result = await reconcileTokenImageOperation({
      telegramId: authentication.telegramId, characterId, requestId: requestId.trim(),
    })
    return reply(result.body, result.status)
  } catch {
    return reply({ error: 'image_reconciliation_failed' }, 500)
  }
}