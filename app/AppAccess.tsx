"use client"

import { useEffect, type ReactNode } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import BottomNav from '@/components/BottomNav'
import SwipeBack from '@/components/SwipeBack'
import { BootstrapNotice, useUser } from '@/lib/UserContext'
import { onboardingState } from '@/lib/onboarding-state'
import { TonProviderClient } from '@/app/TonProviderClient'

export function AppAccess({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const { user, loading, status } = useUser()
  const confirmed = !loading && status === 'ready' && !!user
  const complete = confirmed && onboardingState(user).complete
  const onboardingPage = pathname === '/onboarding'
  const legalPage = pathname === '/legal/privacy' || pathname === '/legal/terms'
  const outsideApp = onboardingPage || legalPage

  useEffect(() => {
    if (confirmed && !complete && !outsideApp) router.replace('/onboarding')
  }, [confirmed, complete, outsideApp, router])

  if (onboardingPage || (legalPage && !complete)) {
    return <div className="app-shell"><div className="app-content">{children}</div></div>
  }
  if (!confirmed) return <BootstrapNotice />
  if (!complete) return <div className="spinner-full"><div className="spinner" /></div>

  return (
    <TonProviderClient>
      <SwipeBack />
      <div className="app-shell">
        <div className="app-content">{children}</div>
        <BottomNav />
      </div>
    </TonProviderClient>
  )
}
