"use client"

import { useEffect, useRef, useState } from 'react'
import { DAILY_MESSAGES } from '@/lib/constants'
import { localDailyClaimState } from '@/lib/daily-claim-state'
import { readCryptoIntent } from '@/lib/crypto-request-client'
import { hasPendingGacha } from '@/lib/gacha-request-client'
import { hasPendingExchange } from '@/lib/gem-exchange-client'
import { tgFetch } from '@/lib/telegram-fetch'
import { useUser } from '@/lib/UserContext'
import { vipTonKey } from '@/lib/vip-ton-client'

const retryOnNextEntryAfter = 5 * 60 * 1000

function canPrompt(owner: string) {
  try {
    return typeof HTMLDialogElement !== 'undefined'
      && typeof HTMLDialogElement.prototype.showModal === 'function'
      && document.visibilityState === 'visible'
      && !localStorage.getItem('taboo:stars:pending:' + owner)
      && !localStorage.getItem(vipTonKey(owner))
      && !readCryptoIntent(localStorage, owner)
      && !hasPendingGacha(localStorage, owner)
      && !hasPendingExchange(localStorage, owner)
  } catch {
    return false
  }
}

async function reserve(owner: string) {
  const key = 'taboo:daily-reminder:until:' + owner
  const deferred = { show: false, checkAfter: Date.now() + retryOnNextEntryAfter }
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 3000)
  try {
    const cachedUntil = Number(localStorage.getItem(key))
    if (cachedUntil > Date.now()) return { show: false, checkAfter: cachedUntil }
    const response = await tgFetch('/api/daily/reminder', { method: 'POST', signal: controller.signal })
    if (!response.ok) return deferred
    const { show, retryAfter } = await response.json()
    if (!Number.isSafeInteger(retryAfter) || retryAfter <= 0) return deferred
    const checkAfter = Date.now() + retryAfter * 1000
    try { localStorage.setItem(key, String(checkAfter)) } catch {}
    return { show: show === true, checkAfter }
  } catch {
    return deferred
  } finally {
    clearTimeout(timeout)
  }
}

export default function DailyRewardReminder({ blocked }: { blocked: boolean }) {
  const { user, lang, refresh } = useUser()
  const owner = user?.telegram_id
  const lastClaim = user?.last_daily_claim
  const available = lastClaim !== undefined && localDailyClaimState(lastClaim, Date.now()).canClaim
  const [opened, setOpened] = useState(false)
  const [claim, setClaim] = useState<'idle' | 'pending' | 'claimed' | 'used' | 'unknown'>('idle')
  const attempt = useRef<Promise<void> | null>(null)
  const checkAfter = useRef(0)
  const present = useRef<(() => void) | null>(null)
  const locked = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const live = useRef(false)

  useEffect(() => {
    live.current = true
    return () => { live.current = false }
  }, [])

  useEffect(() => {
    if (blocked) {
      setOpened(false)
      return
    }
    if (!owner || lastClaim === undefined) return
    const eligible = () => canPrompt(owner) && localDailyClaimState(lastClaim, Date.now()).canClaim
    present.current = () => {
      if (!eligible()) return
      locked.current = false
      setClaim('idle')
      setOpened(true)
    }
    function checkOnEntry() {
      checkPendingOperation()
      if (!owner || attempt.current || Date.now() < checkAfter.current || !eligible()) return
      attempt.current = reserve(owner).then(decision => {
        checkAfter.current = decision.checkAfter
        if (decision.show) present.current?.()
      }).finally(() => { attempt.current = null })
    }
    function checkPendingOperation() {
      if (owner && document.visibilityState === 'visible' && !canPrompt(owner)) setOpened(false)
    }
    checkOnEntry()
    document.addEventListener('visibilitychange', checkOnEntry)
    window.addEventListener('storage', checkPendingOperation)
    return () => {
      present.current = null
      document.removeEventListener('visibilitychange', checkOnEntry)
      window.removeEventListener('storage', checkPendingOperation)
    }
  }, [owner, blocked, lastClaim])

  const show = opened && !blocked && (available || claim !== 'idle')
  useEffect(() => {
    if (!available && claim === 'idle') setOpened(false)
  }, [available, claim])

  useEffect(() => {
    const element = dialog.current
    if (!show || !element) return
    element.showModal()
    return () => { if (element.open) element.close() }
  }, [show])

  const es = lang === 'es'
  const close = () => setOpened(false)
  async function claimReward() {
    if (!owner || !show || locked.current || !canPrompt(owner)) return
    locked.current = true
    setClaim('pending')
    let result: 'claimed' | 'used' | 'unknown' = 'unknown'
    try {
      const response = await tgFetch('/api/daily', { method: 'POST' })
      const data = await response.json()
      if (response.ok && data.claimed === DAILY_MESSAGES) result = 'claimed'
      if (response.status === 429 && typeof data.last_daily_claim === 'string') result = 'used'
    } catch {}
    if (!live.current) return
    setClaim(result)
    void refresh().catch(() => {})
  }

  if (!show) return null
  const pending = claim === 'pending'
  const result = claim === 'claimed' || claim === 'used' || claim === 'unknown'
  const title = es ? 'Recompensa diaria' : 'Daily reward'

  return (
    <dialog
      ref={dialog}
      className="modal-box chat-tool-dialog text-center"
      aria-label={title}
      onCancel={event => { event.preventDefault(); if (!locked.current || result) close() }}
    >
      <span className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-full bg-purple-900/50 text-3xl shadow-[0_0_24px_#a855f766]" aria-hidden="true">🎁</span>
      <h2 className="modal-title">{title}</h2>
      <p className="modal-desc" role={result ? 'status' : undefined}>
        {claim === 'claimed'
          ? (es ? `Recibiste ${DAILY_MESSAGES} mensajes gratis.` : `You received ${DAILY_MESSAGES} free messages.`)
          : claim === 'used'
            ? (es ? 'Ya reclamaste la recompensa de este ciclo.' : 'You already claimed this cycle’s reward.')
            : claim === 'unknown'
              ? (es ? 'No pudimos confirmar el resultado. Puedes consultar tu recompensa en Recompensas.' : 'We couldn’t confirm the result. You can check your reward in Rewards.')
              : (es ? `Tienes ${DAILY_MESSAGES} mensajes gratis disponibles.` : `You have ${DAILY_MESSAGES} free messages to claim.`)}
      </p>
      {!result && (
        <button type="button" className="btn-primary w-full disabled:opacity-60" disabled={pending} onClick={claimReward}>
          {pending ? (es ? 'Reclamando…' : 'Claiming…') : (es ? 'Reclamar' : 'Claim')}
        </button>
      )}
      <button type="button" className="mt-2 min-h-11 w-full rounded-xl text-sm text-purple-200 disabled:opacity-60" disabled={pending} onClick={close}>
        {result ? (es ? 'Cerrar' : 'Close') : (es ? 'Ahora no' : 'Not now')}
      </button>
    </dialog>
  )
}
