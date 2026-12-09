'use client'

import { useState } from 'react'
import { hasPendingExchange, pendingExchangeAmount } from '@/lib/gem-exchange-client'
import { parseExchangeAmount } from '@/lib/gem-exchange-amount'

type Props = {
  lang: string
  gems: number
  owner: string
  exchanging: boolean
  onExchange: (amount: number | null) => void
  onClose: () => void
}

export default function GemExchangeModal({ lang, gems, owner, exchanging, onExchange, onClose }: Props) {
  const [input, setInput] = useState('2')
  const pending = hasPendingExchange(localStorage, owner)
  const amount = pending ? pendingExchangeAmount(localStorage, owner) : parseExchangeAmount(input)
  const valid = amount !== null && amount <= gems
  const messages = amount !== null && (pending || valid) ? amount / 2 * 3 : null

  return (
    <div className="modal-backdrop" onClick={() => !exchanging && onClose()}>
      <div className="modal-box" style={{ maxHeight: '100%', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ fontSize: 40, textAlign: 'center', marginBottom: 8 }}>🔄</div>
        <h3 className="modal-title" style={{ textAlign: 'center', marginBottom: 4 }}>
          {lang === 'es' ? 'Cambia tus gemas' : 'Exchange your gems'}
        </h3>
        <p className="modal-desc" style={{ textAlign: 'center', marginBottom: 16 }}>
          {lang === 'es' ? 'Convierte tus Gemas de Pago en Mensajes de Chat.' : 'Convert your Paid Gems into Chat Messages.'}
        </p>

        <div style={{ background: 'rgba(0,0,0,0.2)', padding: 16, borderRadius: 14, marginBottom: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
            <span style={{ fontSize: 13, color: '#a395c9' }}>{lang === 'es' ? 'Tus gemas:' : 'Your gems:'}</span>
            <span style={{ fontSize: 14, fontWeight: 700, color: '#f5f0ff' }}>💎 {gems}</span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 }}>
            <div style={{ textAlign: 'center', flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
              <p style={{ fontSize: 11, color: '#8b8b9e', margin: '0 0 4px 0' }}>{lang === 'es' ? 'Entregas' : 'You give'}</p>
              <p style={{ fontSize: 20, fontWeight: 900, color: '#a855f7', margin: 0 }}>💎 {amount ?? '—'}</p>
            </div>
            <div style={{ fontSize: 20, color: '#6b6b7e' }}>➡️</div>
            <div style={{ textAlign: 'center', flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
              <p style={{ fontSize: 11, color: '#8b8b9e', margin: '0 0 4px 0' }}>{lang === 'es' ? 'Recibes' : 'You get'}</p>
              <p aria-live="polite" style={{ fontSize: 20, fontWeight: 900, color: '#22c55e', margin: 0 }}>💌 {messages ?? '—'}</p>
            </div>
          </div>
        </div>

        <p style={{ fontSize: 11, color: '#a395c9', textAlign: 'center', marginBottom: 8, fontWeight: 600 }}>
          {lang === 'es' ? 'Selecciona cuántas gemas cambiar:' : 'Select how many gems to exchange:'}
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 16 }}>
          {[2, 10, 50, 100].map((amt) => {
            const isDisabled = pending || exchanging || gems < amt
            return (
              <button
                key={amt}
                type="button"
                onClick={() => setInput(String(amt))}
                disabled={isDisabled}
                style={{
                  padding: '10px 0',
                  borderRadius: 10,
                  background: amount === amt ? 'linear-gradient(135deg, #a855f7 0%, #ec4899 100%)' : 'rgba(255,255,255,0.05)',
                  border: amount === amt ? 'none' : '1px solid rgba(255,255,255,0.1)',
                  color: isDisabled ? '#6b6b7e' : '#fff',
                  fontSize: 14,
                  fontWeight: 700,
                  cursor: isDisabled ? 'not-allowed' : 'pointer',
                  fontFamily: 'inherit',
                  opacity: isDisabled ? 0.5 : 1,
                }}
              >
                {amt} 💎
              </button>
            )
          })}
        </div>

        <label style={{ display: 'block', marginBottom: 16, fontSize: 13, color: '#a395c9' }}>
          {lang === 'es' ? 'Cantidad personalizada' : 'Custom amount'}
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={pending ? amount ?? '' : input}
            onChange={(event) => setInput(event.target.value)}
            disabled={pending || exchanging}
            aria-invalid={!pending && input !== '' && !valid}
            style={{
              display: 'block', width: '100%', marginTop: 6, padding: '10px 12px',
              borderRadius: 10, border: '1px solid rgba(168, 85, 247, 0.3)',
              background: 'rgba(0,0,0,0.2)', color: '#f5f0ff', fontSize: 16, fontFamily: 'inherit',
            }}
          />
          {!pending && (
            <span style={{ display: 'block', marginTop: 6, fontSize: 11 }}>
              {lang === 'es' ? 'Número par desde 2, hasta tu saldo disponible.' : 'Even number from 2, up to your available balance.'}
            </span>
          )}
        </label>

        <div className="modal-btn-row">
          <button type="button" onClick={onClose} disabled={exchanging} className="modal-btn secondary">
            {lang === 'es' ? 'Cancelar' : 'Cancel'}
          </button>
          <button
            type="button"
            onClick={() => {
              if (!exchanging && (pending || valid)) onExchange(pending ? null : amount)
            }}
            disabled={exchanging || (!pending && !valid)}
            className="modal-btn primary"
            style={{ background: 'linear-gradient(135deg, #22c55e 0%, #16a34a 100%)', boxShadow: '0 4px 16px rgba(34, 197, 94, 0.4)' }}
          >
            {exchanging
              ? (lang === 'es' ? 'Cambiando...' : 'Exchanging...')
              : pending
                ? (lang === 'es' ? `Recuperar canje anterior (${amount ?? '?'} gemas)` : `Recover previous exchange (${amount ?? '?'} gems)`)
                : (lang === 'es' ? 'Confirmar Cambio' : 'Confirm Exchange')}
          </button>
        </div>
      </div>
    </div>
  )
}
