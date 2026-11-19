"use client"

import posthog from 'posthog-js'
import { sanitizePhotoTelemetry } from './photo-telemetry'
import type { VipPlanId } from './constants'

// Optional, anonymous analytics. No business operation awaits SDK work.
const preferenceKey = 'taboo:optional-analytics:v1'
const receiptKey = 'taboo:optional-analytics-receipts:v1'
export const ANALYTICS_PREFERENCE_EVENT = 'taboo:analytics-preference'
let sessionDisabled = false
let initialized = false
let attempted = false
let lastPage: string | null = null
const sent = new Set<string>()

function isolated(work: () => unknown): boolean {
  try {
    const result: any = work()
    if (result && typeof result.then === 'function') void Promise.resolve(result).catch(() => {})
    return true
  } catch { return false }
}
export function optionalAnalyticsEnabled(): boolean {
  try { return !sessionDisabled && typeof window !== 'undefined' && window.localStorage.getItem(preferenceKey) === 'enabled' }
  catch { return false }
}
export function setOptionalAnalyticsEnabled(enabled: boolean): boolean {
  try {
    if (typeof window === 'undefined') return false
    // A failed persistence write must never prevent disabling in the current WebView.
    if (!enabled) sessionDisabled = true
    window.localStorage.setItem(preferenceKey, enabled ? 'enabled' : 'disabled')
    sessionDisabled = false
    if (!enabled) {
      lastPage = null
      if (initialized) {
        isolated(() => posthog.opt_out_capturing())
        isolated(() => posthog.reset())
      }
    } else {
      initPostHog()
      if (initialized) isolated(() => posthog.opt_in_capturing({ captureEventName: false }))
    }
    window.dispatchEvent(new Event(ANALYTICS_PREFERENCE_EVENT))
    return true
  } catch { return false }
}

// Only numeric/boolean counters and fixed enums are sent. No Telegram IDs,
// character identity, preferences, text, URLs or arbitrary nested properties.
const counters = new Set(['time_seconds','level','new_level','total_messages','cost','gems','amount'])
const booleans = new Set(['free'])
const enums: Record<string, readonly string[]> = {
  source: ['r2','generated','r2_static','pool','turbo','wiro','runware'],
  method: ['stars','crypto'], channel: ['copy','share'], plan: ['weekly','monthly','quarterly','annual'],
  currency: ['XTR','USDT'], page: ['/', '/onboarding', '/settings', '/shop', '/gacha', '/invite', '/chat/[id]', '/other'],
}
const names = new Set(['user_registered','onboarding_completed','character_selected','first_message_sent','level_up','image_generated','audio_generated','vip_page_viewed','vip_purchased','gems_purchased','referral_shared','$pageview'])
function eventId(value: unknown): string | null {
  // Existing durable message IDs or opaque invoice UUID/nonce only; never a reference containing a Telegram ID.
  return typeof value === 'string' && /^(?:image|audio|message|level|vip|gems):(?:[1-9][0-9]{0,15}|[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.test(value) ? value : null
}
function propertiesFor(input: unknown): Record<string, unknown> {
  const clean = sanitizePhotoTelemetry(input) as Record<string, unknown> | null
  const out: Record<string, unknown> = {}
  if (!clean || typeof clean !== 'object') return out
  for (const [key,value] of Object.entries(clean)) {
    if (counters.has(key) && typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER) out[key] = value
    if (booleans.has(key) && typeof value === 'boolean') out[key] = value
    if (Object.hasOwn(enums,key) && typeof value === 'string' && enums[key].includes(value)) out[key] = value
  }
  const id = eventId(clean.event_id ?? clean.$insert_id)
  if (id) out.$insert_id = id
  return out
}
function beforeSend(event: any): any {
  try {
    // Retain SDK envelope fields required by ingestion, never arbitrary user properties.
    const originalTimestamp = Object.getOwnPropertyDescriptor(event, 'timestamp')?.value
    let timestamp = NaN
    try { timestamp = Date.prototype.getTime.call(originalTimestamp) } catch { /* No arbitrary date parsing or getters. */ }
    event = sanitizePhotoTelemetry(event)
    if (!optionalAnalyticsEnabled() || !names.has(event?.event)) return null
    const properties = propertiesFor(event.properties)
    const anonymous = event?.properties?.distinct_id
    if (typeof anonymous === 'string' && /^[a-f0-9-]{32,40}$/i.test(anonymous)) properties.distinct_id = anonymous
    // Public NEXT_PUBLIC project key is required by PostHog ingestion, not an application credential.
    // It comes exclusively from configured code, never from event/user input.
    properties.token = process.env.NEXT_PUBLIC_POSTHOG_KEY
    const output: Record<string, unknown> = { event: event.event, properties }
    if (Number.isFinite(timestamp)) output.timestamp = new Date(timestamp)
    if (typeof event.uuid === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(event.uuid)) output.uuid = event.uuid
    return output
  } catch { return null }
}

export function initPostHog() {
  if (initialized || attempted || !optionalAnalyticsEnabled()) return
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST
  if (!key || !host) return
  attempted = true
  initialized = isolated(() => posthog.init(key, {
    api_host: host, capture_pageview: false, capture_pageleave: false,
    autocapture: false, person_profiles: 'never', persistence: 'memory',
    mask_all_text: true, mask_all_element_attributes: true,
    disable_session_recording: true, capture_performance: false,
    enable_recording_console_log: false, tracing_headers: [], debug: false,
    advanced_disable_flags: true, disable_external_dependency_loading: true,
    session_recording: { recordBody: false, recordHeaders: false,
      maskCapturedNetworkRequestFn: () => null, maskNetworkRequestFn: () => null },
    before_send: beforeSend,
    loaded: (ph) => { isolated(() => ph.stopSessionRecording()) },
  }))
}
// Kept as a safe compatibility boundary for old consumers. Identity is deliberately not exported.
export function identifyUser(_userId: string, _properties?: Record<string, any>) {}
export function resetUser() {
  lastPage = null
  if (initialized) isolated(() => posthog.reset())
}
function alreadySent(id: string): boolean {
  if (sent.has(id)) return true
  try {
    const stored = JSON.parse(window.localStorage.getItem(receiptKey) || '[]')
    return Array.isArray(stored) && stored.includes(id)
  } catch { return false }
}
function remember(id: string) {
  sent.add(id)
  if (sent.size > 256) sent.delete(sent.values().next().value!)
  isolated(() => {
    const previous = JSON.parse(window.localStorage.getItem(receiptKey) || '[]')
    const entries = Array.isArray(previous) ? previous.filter(v => eventId(v)) : []
    window.localStorage.setItem(receiptKey, JSON.stringify([...entries.filter(v=>v!==id),id].slice(-256)))
  })
}
export function capture(event: string, properties?: Record<string, any>) {
  if (!optionalAnalyticsEnabled() || !names.has(event)) return
  initPostHog()
  const input = sanitizePhotoTelemetry(properties)
  if (!initialized || input?.replay === true) return
  const safe = propertiesFor(input), id = eventId(safe.$insert_id)
  if (event === 'gems_purchased') safe.currency = safe.method === 'stars' ? 'XTR' : 'USDT'
  if (['image_generated','audio_generated','vip_purchased','gems_purchased','first_message_sent','level_up'].includes(event) && !id) return
  if (id && alreadySent(id)) return
  // Remember before SDK dispatch: best effort, at most one local attempt. Not exactly-once delivery.
  if (id) remember(id)
  isolated(() => posthog.capture(event, safe))
}
export function capturePageView(pathname = '/') {
  const page = pathname.startsWith('/chat/') ? '/chat/[id]' :
    ['/', '/onboarding', '/settings', '/shop', '/gacha', '/invite'].includes(pathname) ? pathname : '/other'
  if (!optionalAnalyticsEnabled() || lastPage === page) return
  initPostHog()
  if (!initialized) return
  lastPage = page
  capture('$pageview', {page})
}

export const Analytics = {
  // ─── Onboarding ───
  userRegistered: (props: { telegram_id: string; language: string }) => {
    capture('user_registered', props)
  },

  onboardingCompleted: (props: {
    gender: string
    interested_in: string
    time_seconds: number
  }) => {
    capture('onboarding_completed', props)
  },

  // ─── Personajes ───
  characterSelected: (props: {
    archetype: string
    gender: string
    is_vip_archetype: boolean
  }) => {
    capture('character_selected', props)
  },

  // ─── Chat ───
  firstMessageSent: (props: {
    event_id?: string
    character_id: number
    archetype: string
    level: number
  }) => {
    capture('first_message_sent', props)
  },

  levelUp: (props: {
    event_id?: string
    character_id: number
    new_level: number
    total_messages: number
  }) => {
    capture('level_up', props)
  },

  // ─── Imagen / Audio ───
  imageGenerated: (props: {
    event_id?: string
    replay?: boolean
    character_id: number
    source: 'r2' | 'generated'
    image_index: number | null
    cost?: number
    free?: boolean
    level: number
  }) => {
    capture('image_generated', props)
  },

  audioGenerated: (props: {
    event_id?: string
    replay?: boolean
    character_id: number
    cost?: number
    level: number
  }) => {
    capture('audio_generated', props)
  },

  // ─── Monetización ───
  vipPageViewed: (props: { is_vip: boolean }) => {
    capture('vip_page_viewed', props)
  },

  vipPurchased: (props: {
    event_id?: string
    plan: VipPlanId                                             // ✅ FIX: usa el tipo compartido
    method: 'stars' | 'crypto'
    price_usd?: number
    stars?: number
  }) => {
    capture('vip_purchased', props)
  },

  gemsPurchased: (props: {
    event_id?: string
    package_index: number
    gems: number
    method: 'stars' | 'crypto'
    amount: number
  }) => {
    capture('gems_purchased', props)
  },

  // ─── Referidos ───
  referralShared: (props: { channel: 'copy' | 'share' }) => {
    capture('referral_shared', props)
  },
}

// These helpers observe an existing durable-credit response, never authorize a payment.
// Only the random invoice suffix is exported, not the owner-bearing reference.
export function recordConfirmedVipCredit(data: any, reference: string, plan: VipPlanId) {
  const id = /^VIP_(weekly|monthly|quarterly|annual)_[0-9]+_([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.exec(reference)
  if (data?.status !== 'paid' || data.already || !id || id[1] !== plan || data.subscription?.plan !== plan ||
      typeof data.subscription.expires_at !== 'string' || !Number.isFinite(Date.parse(data.subscription.expires_at))) return
  Analytics.vipPurchased({ plan, method:'crypto', event_id:'vip:'+id[2] })
}
export function recordConfirmedGemCredit(data: any, reference: string) {
  const id = /^TABOO_[0-9]+_gems_(0|[1-9][0-9]*)_([a-f0-9]{32})$/.exec(reference)
  if (data?.status !== 'paid' || data.already || !id || !Number.isSafeInteger(data.package_index) || data.package_index !== Number(id[1]) ||
      !Number.isSafeInteger(data.gems_added) || data.gems_added<=0 || typeof data.usdt_amount !== 'number' || !Number.isFinite(data.usdt_amount) || data.usdt_amount<=0) return
  Analytics.gemsPurchased({ package_index:data.package_index, gems:data.gems_added, method:'crypto', amount:data.usdt_amount, event_id:'gems:'+id[2] })
}
