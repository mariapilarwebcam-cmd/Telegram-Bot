// sentry.client.config.ts

import * as Sentry from '@sentry/nextjs'
import { sanitizePhotoTelemetry } from '@/lib/photo-telemetry'

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  tracesSampleRate: 0.1,
  debug: false,
  sendDefaultPii: false,
  // Signed object requests must never receive sentry-trace/baggage headers.
  tracePropagationTargets: [],
  beforeSend: (event) => sanitizePhotoTelemetry(event),
  beforeSendTransaction: (event) => sanitizePhotoTelemetry(event),
  beforeSendSpan: (span) => sanitizePhotoTelemetry(span),
  beforeBreadcrumb: (breadcrumb) => sanitizePhotoTelemetry(breadcrumb),
  replaysOnErrorSampleRate: 0,
  replaysSessionSampleRate: 0,
  integrations: [],
  enabled: process.env.NODE_ENV === 'production',
})