'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { tgFetch } from '@/lib/telegram-fetch'

export default function NarrativeMemoryPanel({ characterId, language, open, onGeneration }: {
  characterId: number
  language: 'es' | 'en'
  open: boolean
  onGeneration: (generation: string | null) => void
}) {
  const live = useRef(true)
  const requestInFlight = useRef(false)
  const needsReload = useRef(false)
  const [state, setState] = useState<any>(null)
  const [available, setAvailable] = useState(false)
  const [eligible, setEligible] = useState(false)
  const [basic, setBasic] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const es = language === 'es'

  const load = useCallback(async () => {
    if (!live.current) return
    requestInFlight.current = true
    setBusy(true)
    try {
      const r = await tgFetch('/api/narrative-memory?character_id=' + characterId, { cache: 'no-store' })
      if (!r.ok) throw Error()
      const b = await r.json()
      if (!live.current) return
      onGeneration(b.generation ?? null)
      setAvailable(b.available === true)
      setEligible(b.eligible === true)
      setBasic(b.basic === true)
      setState(b.state)
      setLoaded(true)
      needsReload.current = false
      setError(false)
    } catch {
      if (live.current) {
        needsReload.current = true
        setError(true)
      }
    } finally {
      requestInFlight.current = false
      if (live.current) setBusy(false)
    }
  }, [characterId, onGeneration])

  useEffect(() => {
    live.current = true
    return () => { live.current = false }
  }, [])

  useEffect(() => {
    if (open && !requestInFlight.current && !needsReload.current) void load()
  }, [open, load])

  const act = async (type: string, extra: any = {}) => {
    if (requestInFlight.current) return
    requestInFlight.current = true
    setBusy(true)
    try {
      const r = await tgFetch('/api/narrative-memory', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ character_id: characterId, epoch: state?.epoch, revision: state?.revision ?? null, type, ...extra }),
      })
      if (!r.ok) throw Error()
      await load()
    } catch {
      needsReload.current = true
      setError(true)
    } finally {
      requestInFlight.current = false
      setBusy(false)
    }
  }

  return (
    <div className="chat-media-preferences" aria-busy={busy}>
      {!loaded && !error && <p className="modal-desc" role="status">{es ? 'Cargando memoria\u2026' : 'Loading memory\u2026'}</p>}
      {loaded && !available && <p className="modal-desc">{es ? 'Memoria desactivada por el sistema.' : 'Memory disabled by the system.'}</p>}
      {loaded && available && (
        <>
          <p className="modal-desc">{es ? 'Borrar la memoria no elimina el historial del chat. Desactivarla conserva los recuerdos.' : 'Clearing memory does not delete your chat history. Disabling it retains memories.'}</p>
          {basic && state?.enabled && <button className="modal-btn secondary" type="button" disabled={busy} onClick={() => void act('pause',{value:!state.paused})}>
            {state.paused ? (es ? 'Reanudar memoria' : 'Resume memory') : (es ? 'Pausar memoria' : 'Pause memory')}
          </button>}
          {!eligible && <p className="modal-desc">{es ? 'Tus recuerdos se conservan. El contexto avanzado requiere VIP activo o mensajes adquiridos disponibles.' : 'Your memories are kept. Advanced context requires active VIP or remaining acquired messages.'}</p>}
          <div className="chat-media-actions">
            <button className="modal-btn secondary" type="button" disabled={busy || !basic && !eligible && !state?.enabled} onClick={() => void act('enabled', { value: !state?.enabled })}>
              {state?.enabled ? (es ? 'Desactivar' : 'Disable') : (es ? 'Activar' : 'Enable')}
            </button>
            <button className="modal-btn secondary" type="button" disabled={busy || !state || !basic && !eligible} onClick={() => {
              const text = window.prompt(es ? 'Recordar' : 'Remember')
              if (text) void act('add', { text })
            }}>{es ? 'Recordar' : 'Remember'}</button>
          </div>
          {state?.paused && <p className="modal-desc">{basic ? (es ? 'La memoria está en pausa.' : 'Memory is paused.') : (es ? 'Se alcanzó el límite de privacidad de la memoria.' : 'Memory has reached its privacy limit.')}</p>}
          {(state?.items ?? []).map((fact: any) => (
            <div key={fact.id} className="chat-media-group">
              <p>{fact.text} {!fact.confirmed && (es ? '(pendiente)' : '(pending)')}</p>
              {basic && <p className="modal-desc">{fact.source > 0 ? (es ? 'Fuente: mensaje ' : 'Source: message ') + fact.source : (es ? 'Alta manual' : 'Added manually')}
                {fact.source_excerpt ? ' — «' + fact.source_excerpt + '»' : ''}</p>}
              <div className="chat-media-actions">
                {!fact.confirmed && <button className="modal-btn secondary" type="button" disabled={busy || !basic && !eligible} onClick={() => void act('confirm', { id: fact.id })}>{es ? 'Confirmar' : 'Confirm'}</button>}
                <button className="modal-btn secondary" type="button" disabled={busy || !basic && !eligible} onClick={() => {
                  const text = window.prompt(es ? 'Corregir' : 'Correct', fact.text)
                  if (text) void act('correct', { id: fact.id, text })
                }}>{es ? 'Corregir' : 'Correct'}</button>
                <button className="modal-btn secondary" type="button" disabled={busy} onClick={() => void act('forget', { id: fact.id })}>{es ? 'Olvidar' : 'Forget'}</button>
              </div>
            </div>
          ))}
          <button className="modal-btn secondary" type="button" disabled={busy || !state} onClick={() => void act('clear')}>
            {es ? 'Borrar toda la memoria' : 'Clear all memory'}
          </button>
        </>
      )}
      {error && (
        <>
          <p className="modal-desc" role="alert">{es ? 'No se pudo confirmar el estado de la memoria. Vuelve a consultar.' : 'Could not confirm memory status. Reload it to check.'}</p>
          <button className="modal-btn secondary" type="button" disabled={busy} onClick={() => void load()}>{es ? 'Volver a consultar' : 'Reload memory'}</button>
        </>
      )}
    </div>
  )
}
