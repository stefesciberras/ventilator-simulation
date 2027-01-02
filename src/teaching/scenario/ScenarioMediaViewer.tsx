import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { createCaseMediaSignedUrl, listCaseMediaByIds } from '../../caseMedia'
import { SharedDraggableModal } from '../SharedDraggableModal'
import { usePausedActions } from '../pausedActions'
import type { ScenarioMediaContent } from './domain'

type MediaEvent = 'acknowledged' | 'ended'
export interface MediaDelivery {
  available?: boolean
  busy: boolean
  load: (signal: AbortSignal) => Promise<Blob>
  retry: () => void
}

interface Props {
  delivery?: MediaDelivery
  media: ScenarioMediaContent
  stageName: string
  hidden: boolean
  onHide: () => void
  acknowledged?: boolean
  ended?: boolean
  position?: number
  savePosition?: (seconds: number) => void
  // Linked instructors can preview, not submit a learner response.
  submit?: (event: MediaEvent) => Promise<boolean>
}

export function ScenarioMediaViewer({ media, stageName, hidden, onHide, acknowledged, ended, position, savePosition, submit, delivery }: Props) {
  const { paused, blocked, run } = usePausedActions()
  const [attempt, setAttempt] = useState(0)
  const [url, setUrl] = useState<string>()
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [accepted, setAccepted] = useState<MediaEvent[]>([])
  const pending = useRef(new Set<MediaEvent>())
  const video = useRef<HTMLVideoElement>(null)
  const playhead = useRef(position ?? 0)
  const live = useRef(false)
  const playing = useRef(false)
  const ready = status === 'ready'
  const done = (event: MediaEvent) => accepted.includes(event) || (event === 'ended' ? ended : acknowledged)

  useLayoutEffect(() => {
    live.current = true
    return () => { live.current = false; video.current?.pause() }
  }, [])

  const load = delivery?.load
  // Renewing the same visit's grant must not interrupt a decoded clip.
  const available = delivery?.available === undefined && url?.startsWith('blob:') ? true : delivery?.available
  const stopped = paused || hidden || Boolean(delivery?.busy)
  useEffect(() => {
    let current = true
    let objectUrl: string | undefined
    const controller = new AbortController()
    if (load && !available) {
      setStatus(available === false ? 'failed' : 'loading')
      setUrl(undefined)
      return
    }
    const resolve = async () => {
      if (load) {
        const blob = await load(controller.signal)
        if (!current) return null
        objectUrl = URL.createObjectURL(blob)
        return objectUrl
      }
      if (!media.mediaId) return /^(https?:|data:|blob:)/i.test(media.storagePath) ? media.storagePath : null
      const rows = await listCaseMediaByIds([media.mediaId])
      const row = rows.find(row => row.id === media.mediaId && row.media_kind === media.mediaKind)
      return current && row ? createCaseMediaSignedUrl(row.storage_path) : null
    }
    void resolve().then(value => {
      if (!current) return
      if (value) setUrl(value)
      else setStatus('failed')
    }).catch(() => { if (current) setStatus('failed') })
    return () => {
      current = false
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [media.mediaId, media.mediaKind, media.storagePath, attempt, load, available])

  useLayoutEffect(() => {
    if (stopped) {
      playing.current = false
      video.current?.pause()
    }
  }, [stopped])

  const send = (event: MediaEvent) => {
    if (!live.current || !submit || !ready || blocked || hidden || delivery?.busy || done(event) || pending.current.has(event)) return
    run(event === 'ended' ? 'Video finished' : 'Acknowledge media', async () => {
      if (!live.current || pending.current.has(event)) return
      pending.current.add(event)
      try {
        if (await submit(event) && live.current && !delivery) setAccepted(previous => [...previous, event])
      } finally {
        pending.current.delete(event)
      }
    })
  }

  const fail = () => {
    playing.current = false
    setStatus('failed')
    setUrl(undefined)
  }
  const title = media.title || 'Scenario media'
  const modal = <SharedDraggableModal ariaLabel="Scenario media" className="shared-scenario-media-modal"
    eyebrow={stageName} title={title} onClose={onHide} closeLabel="Hide media">
    <div className="shared-scenario-runtime-media">
      {status === 'loading' && <small role="status">Loading scenario media…</small>}
      {status === 'failed' && <>
        <small role="alert">This media could not be loaded. Check the file and your access.</small>
        <button type="button" disabled={blocked || delivery?.busy} onClick={() => {
          if (delivery && !available) delivery.retry()
          else { setStatus('loading'); setAttempt(value => value + 1) }
        }}>Retry</button>
      </>}
      {url && (media.mediaKind === 'video' ?
        <video ref={video} aria-label={title} controls={!stopped} playsInline preload="auto" src={url}
          onLoadedMetadata={({ currentTarget: player }) => {
            if (playhead.current > 0 && playhead.current < player.duration) player.currentTime = playhead.current
          }}
          onLoadedData={() => setStatus('ready')}
          onPlay={({ currentTarget: player }) => { if (stopped) player.pause() }}
          onPlaying={() => { playing.current = !stopped }}
          onTimeUpdate={({ currentTarget: player }) => {
            if (!live.current || player.ended || !Number.isFinite(player.currentTime)) return
            playhead.current = player.currentTime
            savePosition?.(player.currentTime)
          }}
          onEnded={({ currentTarget: player }) => {
            if (playing.current && !paused && player.ended) send('ended')
            playing.current = false
          }}
          onError={fail} />
        : <img alt={title} src={url} onLoad={() => setStatus('ready')} onError={fail} />)}
      {paused && <small role="status">Session paused.</small>}
      {delivery?.busy && !paused && <small role="status">Waiting for instructor confirmation…</small>}
      {done('ended') && <small>Video finished.</small>}
      {done('acknowledged') ? <small>Media acknowledged.</small> : submit && status !== 'failed' &&
        <button type="button" disabled={!ready || blocked || delivery?.busy} onClick={() => send('acknowledged')}>Acknowledge media</button>}
    </div>
  </SharedDraggableModal>
  return createPortal(<div hidden={hidden}>{modal}</div>, document.body)
}
