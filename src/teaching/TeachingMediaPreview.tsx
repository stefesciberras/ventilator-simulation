import type { CaseMediaKind } from '../caseMedia'

/** Shared authoring preview. The caller owns the temporary URL, never the scenario. */
export function TeachingMediaPreview({ url, kind, title, thumbnail = false, onError }: {
  url: string
  kind: CaseMediaKind
  title: string
  thumbnail?: boolean
  onError?: () => void
}) {
  return kind === 'video'
    ? <video key={url} src={url} controls={!thumbnail} muted={thumbnail} playsInline preload="metadata"
        aria-label={thumbnail ? undefined : title} aria-hidden={thumbnail} onError={onError} />
    : <img src={url} alt={thumbnail ? '' : title} loading={thumbnail ? 'lazy' : undefined} onError={onError} />
}
