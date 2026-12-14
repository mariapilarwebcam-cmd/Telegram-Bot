"use client"

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { tgFetch } from '@/lib/telegram-fetch'
import { getTranslations } from '@/lib/i18n'
import { getDisplayName, getCharacterImageUrl } from '@/lib/constants'
import { getLevelFromMessages } from '@/lib/levels'
import { useUser, BootstrapNotice } from '@/lib/UserContext'

interface ChatRow {
  id: number
  character_name: string
  archetype: string
  gender: string
  lastMessage: string | null
  lastAt: string | null
  messageCount: number
}

const GRADIENTS = [
  'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
  'linear-gradient(135deg, #f093fb 0%, #f5576c 100%)',
  'linear-gradient(135deg, #4facfe 0%, #00f2fe 100%)',
  'linear-gradient(135deg, #43e97b 0%, #38f9d7 100%)',
  'linear-gradient(135deg, #fa709a 0%, #fee140 100%)',
  'linear-gradient(135deg, #a18cd1 0%, #fbc2eb 100%)',
  'linear-gradient(135deg, #8e2de2 0%, #4a00e0 100%)',
]

function getGradient(key: string) {
  let h = 0
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0
  return GRADIENTS[Math.abs(h) % GRADIENTS.length]
}

function formatChatTime(lastAt: string | null, now: Date, labels: { yesterday: string; daysAgo: string }) {
  if (!lastAt) return ''
  const messageDate = new Date(lastAt)
  if (!Number.isFinite(messageDate.getTime())) return ''

  // UTC represents each local calendar date as a day of equal length across DST changes.
  const localDay = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
  const daysAgo = (localDay(now) - localDay(messageDate)) / 86_400_000
  if (daysAgo === 0) return messageDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (daysAgo === 1) return labels.yesterday
  if (daysAgo > 1) return `${daysAgo} ${labels.daysAgo}`
  return messageDate.toLocaleDateString()
}

export default function ChatsPage() {
  const router = useRouter()
  const { sessionVersion, user, loading: userLoading, lang } = useUser()
  const [chats, setChats] = useState<ChatRow[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [loadedScope, setLoadedScope] = useState<string | null>(null)
  const owner = user?.telegram_id == null ? null : String(user.telegram_id)
  const scopeKey=JSON.stringify([owner,sessionVersion])
  const renderedSession=useRef(sessionVersion)
  const view = useRef({ owner, generation: 0 })
  if (view.current.owner !== owner || renderedSession.current !== sessionVersion) { view.current = { owner, generation: view.current.generation + 1 }; renderedSession.current=sessionVersion }

  useEffect(() => {
    const generation = ++view.current.generation
    const controller = new AbortController()
    const current = () => !controller.signal.aborted && view.current.owner === owner && view.current.generation === generation
    setChats([]); setLoadedScope(null); setLoadError(false)
    if (userLoading || !owner) { setLoading(false); return () => controller.abort() }
    setLoading(true)
    void (async () => {
      try {
        const res = await tgFetch('/api/chat-list', { signal: controller.signal })
        if (!res.ok) throw Error('chat_list_unavailable')
        const data = await res.json()
        if (!Array.isArray(data.chats)) throw Error('chat_list_unconfirmed')
        if (current()) { setChats(data.chats); setLoadedScope(scopeKey) }
      } catch { if (current()) setLoadError(true) }
      finally { if (current()) setLoading(false) }
    })()
    return () => controller.abort()
  }, [owner, userLoading, retry,sessionVersion])

  const t = getTranslations(lang)

  const cleanPreview = (txt: string | null) => {
    if (!txt) return ''
    return txt
      .replace(/\*[^*]*\*/g, '')
      .replace(/<[^>]+>/g, '')
      .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
      .trim()
      .slice(0, 60)
  }

  if (!user) return <BootstrapNotice />

  const now = new Date()
  return (
    <div className="page">
      <header className="page-header">
        <h1 className="page-title">{t.chats}</h1>
      </header>

      {loadError ? (
        <div role="alert" className="empty-state"><p>{lang === 'es' ? 'No se pudieron cargar tus conversaciones.' : 'Your conversations could not be loaded.'}</p><button className="btn-primary" onClick={() => setRetry(n => n + 1)}>{lang === 'es' ? 'Reintentar' : 'Retry'}</button></div>
      ) : loading || loadedScope !== scopeKey ? (
        <div className="spinner-wrap">
          <div className="spinner" />
        </div>
      ) : chats.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon" />
          <p className="empty-title">{t.noChatsYet}</p>
          <p className="empty-desc">{t.noChatsDesc}</p>
          <button onClick={() => router.push('/characters')} className="btn-primary">
            {t.viewCharacters}
          </button>
        </div>
      ) : (
        <div className="chat-list">
          {chats.map((c) => {
            const level = getLevelFromMessages(c.messageCount)
            const avatar = getCharacterImageUrl(c.archetype, c.gender)
            const time = formatChatTime(c.lastAt, now, t)
            const displayName = getDisplayName({
              character_name: c.character_name,
              archetype: c.archetype,
              gender: c.gender,
            })
            return (
              <button
                key={c.id}
                onClick={() => router.push(`/chat/${c.id}`)}
                className="chat-row"
              >
                <div
                  className="avatar-lg"
                  style={{
                    background: getGradient(c.archetype),
                    overflow: 'hidden',
                    position: 'relative',
                  }}
                >
                  {avatar ? (
                    <img
                      src={avatar}
                      alt=""
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: 'cover',
                        objectPosition: 'center 20%',
                      }}
                      onError={(e) => {
                        ;(e.target as HTMLImageElement).style.display = 'none'
                      }}
                    />
                  ) : (
                    displayName?.[0]?.toUpperCase()
                  )}
                </div>
                <div className="chat-row-body">
                  <div className="chat-row-top">
                    <p className="chat-row-name">{displayName}</p>
                    {time && <span className="chat-row-time">{time}</span>}
                  </div>
                  <div className="chat-row-bottom">
                    <span
                      className="level-badge"
                      style={{ color: level.color, background: `${level.color}20` }}
                    >
                      {t[level.badgeKey as keyof typeof t]}
                    </span>
                    <p className="chat-row-preview">
                      {c.lastMessage == null ? t.startChat : cleanPreview(c.lastMessage)}
                    </p>
                  </div>
                </div>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
