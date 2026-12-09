import { localDailyClaimState } from '@/lib/daily-claim-state'

type Props = {
  lang: string
  lastDailyClaim: string | null
  navigate: (href: string) => void
  onExchange: () => void
}

export default function MessageBalanceActions({ lang, lastDailyClaim, navigate, onExchange }: Props) {
  const es = lang === 'es'
  return (
    <>
      <h3 className="modal-title">{es ? '¡Sigue conversando!' : 'Keep the conversation going!'}</h3>
      <p className="modal-desc">
        {es ? 'Consigue más mensajes para continuar hablando con tus personajes favoritos.'
          : 'Get more messages to keep chatting with your favorite characters.'}
      </p>
      <div style={{ display: 'grid', gap: 8 }}>
        <button type="button" className="modal-btn primary" onClick={() => navigate('/shop')}>
          {es ? 'Recargar mensajes' : 'Top up messages'}
        </button>
        {localDailyClaimState(lastDailyClaim, Date.now()).canClaim && (
          <button type="button" className="modal-btn secondary" onClick={() => navigate('/invite#daily-rewards')}>
            {es ? 'Reclamar recompensa diaria' : 'Claim daily reward'}
          </button>
        )}
        <button type="button" className="modal-btn secondary" onClick={() => navigate('/invite#referrals')}>
          {es ? 'Invitar amigos' : 'Invite friends'}
        </button>
        <button type="button" className="modal-btn secondary" onClick={onExchange}>
          {es ? 'Cambiar gemas por mensajes' : 'Exchange gems for messages'}
        </button>
      </div>
    </>
  )
}
