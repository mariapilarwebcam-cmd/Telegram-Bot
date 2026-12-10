import { Redis } from '@upstash/redis/cloudflare'
import { HOURS_BETWEEN_CLAIMS } from '@/lib/constants'
import { withPrivateRoute } from '@/lib/private-route'
import { queryOne } from '@/lib/turso'

const cooldownSeconds = HOURS_BETWEEN_CLAIMS * 3600 + 1
const reserveReminder = `
  if redis.call('SET', KEYS[1], '1', 'NX', 'EX', ARGV[1]) then
    return tonumber(ARGV[1])
  end
  return -math.max(redis.call('TTL', KEYS[1]), 1)
`

export const POST = withPrivateRoute('read', async (request: Request) => {
  const owner = request.headers.get('x-telegram-id-validated')
  if (!owner) return Response.json({ show: false }, { status: 401 })

  const url = process.env.UPSTASH_REDIS_REST_URL?.trim()
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim()
  if (!url || !token) return Response.json({ show: false })

  // Keep the same clock and strict cutoff as POST /api/daily.
  const available = await queryOne(
    `SELECT 1 FROM users WHERE telegram_id = ?
      AND (last_daily_claim IS NULL
        OR last_daily_claim < datetime('now', '-' || ? || ' hours')
        OR last_daily_claim > datetime('now'))`,
    [owner, HOURS_BETWEEN_CLAIMS],
  )
  if (!available) return Response.json({ show: false })

  const redis = new Redis({ url, token, retry: { retries: 0 }, signal: AbortSignal.timeout(1500) })
  // This key guards presentation only. The existing Turso transaction guards claims.
  const result = await redis.eval(reserveReminder, ['daily-reminder:v1:' + owner], [cooldownSeconds])
  if (typeof result !== 'number' || !Number.isSafeInteger(result)) return Response.json({ show: false })
  return Response.json({ show: result > 0, retryAfter: Math.abs(result) })
})
