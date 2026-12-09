import { HOURS_BETWEEN_CLAIMS } from './constants'

export function localDailyClaimState(lastDailyClaim: string | null, now: number) {
  const available = { canClaim: true, hoursRemaining: 0, minutesRemaining: 0 }
  if (!lastDailyClaim) return available

  const timestamp = lastDailyClaim.replace(' ', 'T')
  const utc = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp) ? timestamp : timestamp + 'Z'
  const lastClaimTime = Math.floor(Date.parse(utc) / 1000) * 1000
  const secondsNow = Math.floor(now / 1000) * 1000
  const cooldown = HOURS_BETWEEN_CLAIMS * 3_600_000
  if (!Number.isFinite(lastClaimTime) || lastClaimTime > secondsNow || lastClaimTime + cooldown < secondsNow) {
    return available
  }

  const totalMinutes = Math.max(1, Math.ceil((lastClaimTime + cooldown - secondsNow) / 60_000))
  return { canClaim: false, hoursRemaining: Math.floor(totalMinutes / 60), minutesRemaining: totalMinutes % 60 }
}
