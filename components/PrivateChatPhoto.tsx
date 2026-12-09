import type { PhotoLoadIssue } from '@/lib/photo-memory-cache'

type Props = {
  alt: string
  lang: string
  url?: string
  issue?: PhotoLoadIssue
  reveal?: boolean
  onRetry: () => void
  onError: (url: string) => void
}

export default function PrivateChatPhoto({alt, lang, url, issue, reveal, onRetry, onError}: Props) {
  if (url) return (
    <img
      src={url}
      data-image-url={url}
      alt={alt}
      draggable={false}
      onError={() => onError(url)}
      style={{
        display: 'block', width: '100%', aspectRatio: '832 / 1216', objectFit: 'cover',
        borderRadius: 16, marginTop: 8, boxShadow: '0 8px 24px rgba(168,85,247,0.3)',
        cursor: 'pointer', animation: reveal ? 'unlockReveal 0.8s ease-out' : undefined,
      }}
    />
  )

  if (!issue) return <span role="status">{lang === 'es' ? 'Cargando foto…' : 'Loading photo…'}</span>

  return (
    <button
      type="button"
      className="btn-primary"
      onPointerDown={event => event.stopPropagation()}
      onClick={event => { event.stopPropagation(); onRetry() }}
      style={{ display: 'block', marginTop: 8, minHeight: 44, maxWidth: '100%', whiteSpace: 'normal' }}
    >
      {lang === 'es' ? 'Volver a cargar foto' : 'Reload photo'}
    </button>
  )
}
