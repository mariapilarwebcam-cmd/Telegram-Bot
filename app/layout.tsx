import { Metadata, Viewport } from 'next'
import Script from 'next/script'
import './globals.css'
import { UserProvider } from '@/lib/UserContext'
import { PostHogProvider } from './providers'
import { AppAccess } from './AppAccess'

export const metadata: Metadata = {
  title: 'Taboo Realm',
  description: 'Experiencia de chat con personajes de IA',
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  userScalable: true,
  themeColor: '#0a0a0f',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="es" suppressHydrationWarning>
      <head>
        <Script src="https://telegram.org/js/telegram-web-app.js" strategy="beforeInteractive" />
      </head>
      <body className="antialiased">
        <PostHogProvider>
          <UserProvider>
            <AppAccess>{children}</AppAccess>
          </UserProvider>
        </PostHogProvider>
      </body>
    </html>
  )
}
