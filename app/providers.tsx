"use client"
import { ReactNode, useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { initPostHog, capturePageView, setOptionalAnalyticsEnabled, ANALYTICS_PREFERENCE_EVENT } from '@/lib/posthog'

export function PostHogProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  useEffect(() => {
    const update = () => { initPostHog(); if (pathname) capturePageView(pathname) }
    // Other WebViews/tabs share the preference, never a Telegram identity.
    const storage = (event: StorageEvent) => {
      if (event.key === null || event.key === 'taboo:optional-analytics:v1') {
        setOptionalAnalyticsEnabled(event.newValue === 'enabled')
      }
    }
    update()
    window.addEventListener(ANALYTICS_PREFERENCE_EVENT, update)
    window.addEventListener('storage', storage)
    return () => {
      window.removeEventListener(ANALYTICS_PREFERENCE_EVENT, update)
      window.removeEventListener('storage', storage)
    }
  }, [pathname])
  return <>{children}</>
}
