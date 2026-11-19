// lib/posthog.ts
"use client"

import posthog from 'posthog-js'
import { sanitizePhotoTelemetry, photoTelemetryBeforeSend, PRIVATE_PHOTO_TELEMETRY_REDACTED } from './photo-telemetry'
import type { VipPlanId } from './constants'                    // ✅ NUEVO

let initialized = false

// ═══════════════════════════════════════════════════════════════
// Inicialización (una sola vez)
// ═══════════════════════════════════════════════════════════════
export function initPostHog() {
  if (initialized) return
  if (typeof window === 'undefined') return

  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST

  if (!key || !host) {
    console.warn('[PostHog] Missing env vars — analytics disabled')
    return
  }

  posthog.init(key, {
    api_host: host,
    capture_pageview: false, // lo controlamos manualmente
    capture_pageleave: true,
    autocapture: true,
    // Keep click counts, never collect conversation text or private DOM attributes.
    mask_all_text: true,
    mask_all_element_attributes: true,
    // Replay/network capture is disabled locally; autocapture and remote feature flags are preserved.
    disable_session_recording: true,
    capture_performance: false,
    enable_recording_console_log: false,
    tracing_headers: [],
    debug: false,
    session_recording: {
      recordBody: false,
      recordHeaders: false,
      maskCapturedNetworkRequestFn: () => null,
      maskNetworkRequestFn: () => null,
    },
    before_send: (event) => photoTelemetryBeforeSend(event),
    persistence: 'localStorage',
    loaded: (ph) => {
      ph.stopSessionRecording()
    },
  })

  initialized = true
}

// ═══════════════════════════════════════════════════════════════
// Helpers base
// ═══════════════════════════════════════════════════════════════
export function identifyUser(
  userId: string,
  properties?: Record<string, any>
) {
  if (typeof window === 'undefined') return
  if (!initialized) return
  const safeId = sanitizePhotoTelemetry(userId)
  if (!safeId || safeId === PRIVATE_PHOTO_TELEMETRY_REDACTED) return
  posthog.identify(safeId, sanitizePhotoTelemetry(properties) ?? undefined)
}

export function capture(event: string, properties?: Record<string, any>) {
  if (typeof window === 'undefined') return
  if (!initialized) return
  const safeName = sanitizePhotoTelemetry(event)
  if (!safeName || safeName === PRIVATE_PHOTO_TELEMETRY_REDACTED) return
  posthog.capture(safeName, sanitizePhotoTelemetry(properties) ?? undefined)
}

export function capturePageView() {
  if (typeof window === 'undefined') return
  if (!initialized) return
  posthog.capture('$pageview')
}

export function resetUser() {
  if (typeof window === 'undefined') return
  if (!initialized) return
  posthog.reset()
}

// ═══════════════════════════════════════════════════════════════
// Eventos predefinidos — 12 eventos clave del proyecto
// ═══════════════════════════════════════════════════════════════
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
    character_id: number
    archetype: string
    level: number
  }) => {
    capture('first_message_sent', props)
  },

  levelUp: (props: {
    character_id: number
    new_level: number
    total_messages: number
  }) => {
    capture('level_up', props)
  },

  // ─── Imagen / Audio ───
  imageGenerated: (props: {
    character_id: number
    source: 'r2' | 'generated'
    image_index: number | null
    cost: number
    free: boolean
    level: number
  }) => {
    capture('image_generated', props)
  },

  audioGenerated: (props: {
    character_id: number
    cost: number
    level: number
  }) => {
    capture('audio_generated', props)
  },

  // ─── Monetización ───
  vipPageViewed: (props: { is_vip: boolean }) => {
    capture('vip_page_viewed', props)
  },

  vipPurchased: (props: {
    plan: VipPlanId                                             // ✅ FIX: usa el tipo compartido
    method: 'stars' | 'crypto'
    price_usd: number
    stars: number
  }) => {
    capture('vip_purchased', props)
  },

  gemsPurchased: (props: {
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
