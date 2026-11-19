// sentry.client.config.ts

import * as Sentry from '@sentry/nextjs'
import { minimizeSentryEvent, minimizeSentryBreadcrumb, minimizeSentrySpan } from '@/lib/sentry-privacy'

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  tracesSampleRate: 0.1,
  debug: false,
  sendDefaultPii: false,
  // Signed object requests must never receive sentry-trace/baggage headers.
  tracePropagationTargets: [],
  beforeSend: (event) => minimizeSentryEvent(event),
  beforeSendTransaction: (event) => minimizeSentryEvent(event),
  beforeSendSpan: (span) => minimizeSentrySpan(span),
  beforeBreadcrumb: (breadcrumb) => minimizeSentryBreadcrumb(breadcrumb),
  replaysOnErrorSampleRate: 0,
  replaysSessionSampleRate: 0,
  integrations: [],
  enabled: process.env.NODE_ENV === 'production',
})