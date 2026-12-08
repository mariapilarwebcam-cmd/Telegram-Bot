'use client'

import { useEffect, useState } from 'react'
import { tgFetch } from '@/lib/telegram-fetch'

type Media = 'photo' | 'audio'
type Preference = { tag: string; choice: 'prefer' | 'avoid' }
type Settings = {
  enabled: boolean
  revision?: number
  can_pause_photo_offers?: boolean
  state: { blocked: Media[]; preferences: Preference[]; vip_photo_pause?: true }
}
type Change =
  | { type: 'enabled' | 'vip_photo_offers'; value: boolean }
  | { type: 'block' | 'resume'; media: Media }
  | { type: 'prefer' | 'avoid' | 'forget'; tag: string }
  | { type: 'clear' }

const mediaKinds: Media[] = ['photo', 'audio']

export default function CommercialPreferences({ characterId, language, privacy = false }: { characterId: number; language: 'es' | 'en'; privacy?: boolean }) {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const es = language === 'es'
  const labels: Record<string, string> = {
    photo: es ? 'Fotografías' : 'Photos',
    audio: es ? 'Audios' : 'Audio',
    garden: es ? 'Jardín' : 'Garden',
    bedroom: es ? 'Habitación' : 'Bedroom',
    bathroom: es ? 'Baño' : 'Bathroom',
    sunset_beach: es ? 'Playa' : 'Beach',
    kitchen_intimacy: es ? 'Cocina' : 'Kitchen',
    post_workout: es ? 'Después de entrenar' : 'After workout',
  }

  useEffect(() => {
    let current = true
    async function load() {
      try {
        const response = await tgFetch('/api/commercial/preferences?character_id=' + characterId, { method: 'GET' })
        if (!response.ok) throw Error('preferences_unavailable')
        const data = await response.json()
        if (current) {
          setSettings(data)
          setError(false)
        }
      } catch {
        if (current) setError(true)
      }
    }
    void load()
    return () => { current = false }
  }, [characterId, reload])

  async function change(value: Change) {
    if (busy || settings?.revision === undefined) return
    setBusy(true)
    try {
      const response = await tgFetch('/api/commercial/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ character_id: characterId, revision: settings.revision, change: value }),
      })
      if (!response.ok) throw Error('preferences_update_failed')
      setSettings(await response.json())
      setError(false)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="chat-media-preferences" aria-busy={busy || (!settings && !error)}>
      {error && (
        <>
          <p className="modal-desc" role="alert">
            {es ? 'No se pudieron actualizar las preferencias.' : 'Could not refresh your preferences.'}
          </p>
          <button type="button" className="modal-btn secondary" disabled={busy} onClick={() => {
            setSettings(null)
            setError(false)
            setReload(previous => previous + 1)
          }}>
            {es ? 'Volver a consultar' : 'Refresh preferences'}
          </button>
        </>
      )}
      {!settings && !error && (
        <p className="modal-desc" role="status">{es ? 'Cargando preferencias…' : 'Loading preferences…'}</p>
      )}
      {settings && settings.revision === undefined && (
        <p className="modal-desc">{es ? 'Preferencias no disponibles.' : 'Preferences unavailable.'}</p>
      )}
      {settings?.revision !== undefined && (
        <>
          {privacy && (
            <button type="button" className="modal-btn secondary" disabled={busy} onClick={() => change({ type: 'enabled', value: !settings.enabled })}>
              {settings.enabled
                ? (es ? 'Desactivar personalización multimedia' : 'Turn off multimedia personalization')
                : (es ? 'Activar personalización multimedia' : 'Turn on multimedia personalization')}
            </button>
          )}
          {!privacy && mediaKinds.map(media => {
            const blocked = settings.state.blocked.includes(media)
            return (
              <section key={media} className="chat-media-group">
                <h3>{labels[media]}</h3>
                <div className="chat-media-actions">
                  {media === 'audio' && (
                    <button type="button" className="modal-btn secondary" disabled={busy} onClick={() => change({ type: blocked ? 'resume' : 'block', media })}>
                      {blocked ? (es ? 'Permitir propuestas' : 'Allow offers') : (es ? 'No ofrecer' : 'Do not offer')}
                    </button>
                  )}
                  {media === 'photo' && settings.can_pause_photo_offers && (
                    <button type="button" className="modal-btn secondary" disabled={busy} onClick={() => change({ type: 'vip_photo_offers', value: !!settings.state.vip_photo_pause })}>
                      {settings.state.vip_photo_pause
                        ? (es ? 'Reanudar ofertas de fotos' : 'Resume photo offers')
                        : (es ? 'Pausar ofertas de fotos' : 'Pause photo offers')}
                    </button>
                  )}
                  <button type="button" className="modal-btn secondary" disabled={busy} onClick={() => change({ type: 'prefer', tag: 'medium:' + media })}>
                    {es ? 'Prefiero' : 'Prefer'}
                  </button>
                </div>
              </section>
            )
          })}
          {!privacy && settings.state.preferences.map(preference => (
            <section key={preference.tag} className="chat-media-group">
              <h3>{labels[preference.tag.split(':').at(-1) ?? ''] ?? preference.tag}</h3>
              <p>{preference.choice === 'prefer' ? (es ? 'Preferido' : 'Preferred') : (es ? 'Evitar' : 'Avoid')}</p>
              <div className="chat-media-actions">
                <button type="button" className="modal-btn secondary" disabled={busy} onClick={() => change({ type: preference.choice === 'prefer' ? 'avoid' : 'prefer', tag: preference.tag })}>
                  {es ? 'Corregir' : 'Correct'}
                </button>
                <button type="button" className="modal-btn secondary" disabled={busy} onClick={() => change({ type: 'forget', tag: preference.tag })}>
                  {es ? 'Olvidar' : 'Forget'}
                </button>
              </div>
            </section>
          ))}
          <button type="button" className="modal-btn secondary" disabled={busy} onClick={() => change({ type: 'clear' })}>
            {es ? 'Borrar preferencias comerciales' : 'Clear commercial preferences'}
          </button>
        </>
      )}
    </div>
  )
}
