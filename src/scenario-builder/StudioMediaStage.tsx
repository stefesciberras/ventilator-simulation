import { useEffect, useRef, useState } from 'react'
import {
  CASE_MEDIA_ACCEPT, caseMediaSizeLabel, createCaseMediaSignedUrl, listInstructorCaseMedia, uploadCaseMedia, type CaseMediaRow,
} from '../caseMedia'
import { TeachingMediaPreview } from '../teaching/TeachingMediaPreview'
import { teachingEnvironmentLabel } from '../teaching/environments'
import type { SharedScenarioMediaContent } from '../teaching/scenario/authoringTypes'
import type { ScenarioProductId } from '../teaching/scenario/products'
import { bindMedia, directMedia, emptyMedia, mediaEnvironments } from './mediaAuthoring'
import './StudioMediaStage.css'

const pageSize = 8

function Preview({ media, thumbnail = false }: { media: SharedScenarioMediaContent; thumbnail?: boolean }) {
  const { storagePath, mediaId } = media
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!mediaId) return
    let active = true
    setFailed(false)
    setUrl('')
    void createCaseMediaSignedUrl(storagePath).then(value => {
      if (active) setUrl(value)
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [mediaId, storagePath, retry])
  if (failed) return thumbnail ? <small>Unavailable</small> : <div role="alert">
    Preview unavailable. Check access or file format. <button type="button" onClick={() => { setFailed(false); setRetry(retry + 1) }}>Retry</button>
  </div>
  const src = mediaId ? url : storagePath
  return src ? <TeachingMediaPreview url={src} title={media.title || 'Media preview'} kind={media.mediaKind}
    thumbnail={thumbnail} onError={() => setFailed(true)} /> : <small>Loading…</small>
}

export function StudioMediaStage({ product, media, onChange }: {
  product: ScenarioProductId
  media: SharedScenarioMediaContent
  onChange: (media: SharedScenarioMediaContent) => void
}) {
  const environment = mediaEnvironments[product]
  const [choosing, setChoosing] = useState(false)
  const [preview, setPreview] = useState(false)
  const [library, setLibrary] = useState<CaseMediaRow[]>()
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState(false)
  const [page, setPage] = useState(0)
  const [reload, setReload] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const needsLibrary = choosing || Boolean(media.mediaId && !directMedia(media.storagePath))
  useEffect(() => {
    if (!needsLibrary) return
    let active = true
    setLibrary(undefined)
    setPage(0)
    void listInstructorCaseMedia(environment).then(rows => {
      if (active) { setLibrary(rows); setError('') }
    }).catch(() => { if (active) setError('Cannot load your media library. Check your sign-in and connection.') })
    return () => { active = false }
  }, [environment, needsLibrary, reload])

  const selected = library?.find(row => row.id === media.mediaId)
  const direct = directMedia(media.storagePath)
  const available = direct || Boolean(selected && selected.storage_path === media.storagePath &&
    selected.media_kind === media.mediaKind && selected.mime_type === media.mimeType)
  const select = (next: SharedScenarioMediaContent) => {
    setError('')
    setChoosing(false)
    setPreview(false)
    onChange(next)
  }
  const upload = async (file: File) => {
    setUploading(true)
    setError('')
    try {
      const row = await uploadCaseMedia(file, undefined, [environment])
      if (mounted.current) {
        select(bindMedia(row))
        setReload(current => current + 1)
      }
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : 'Upload failed.')
    } finally {
      if (mounted.current) setUploading(false)
    }
  }

  return <section className="shared-scenario-content-card studio-media-stage" aria-label="Media stage">
    <h3>Media stage</h3>
    <div className="studio-media-actions">
      <button type="button" aria-expanded={choosing} disabled={uploading} onClick={() => {
        setError('')
        setChoosing(!choosing)
        setPreview(false)
        if (!choosing) setReload(current => current + 1)
      }}>{choosing ? 'Close library' : media.storagePath ? 'Replace from library' : 'Choose from library'}</button>
      <button type="button" disabled={uploading} onClick={() => input.current?.click()}>{uploading ? 'Uploading…' : 'Upload'}</button>
      <input ref={input} hidden type="file" accept={CASE_MEDIA_ACCEPT} aria-label="Upload media file" onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void upload(file)
      }} />
      {media.storagePath && <>
        <button type="button" aria-expanded={preview} disabled={!available || uploading} onClick={() => {
          setChoosing(false)
          setPreview(!preview)
        }}>{preview ? 'Hide preview' : 'Preview'}</button>
        <button type="button" disabled={uploading} onClick={() => select(emptyMedia())}>Remove from stage</button>
      </>}
    </div>
    {error && <div role="alert">{error} {needsLibrary && !library && <button type="button" onClick={() => {
      setError('')
      setReload(value => value + 1)
    }}>Retry</button>}</div>}
    {needsLibrary && !library && !error && <small role="status">Loading library…</small>}
    {choosing && library && <section aria-label="Media library">
      <strong>{teachingEnvironmentLabel(environment)} · Media library</strong>
      {!library.length && <p>No media for this product. Upload an image or video.</p>}
      <div className="studio-media-grid">
        {library.slice(page * pageSize, (page + 1) * pageSize).map(row => <button key={row.id} type="button"
          disabled={uploading} aria-pressed={row.id === media.mediaId} onClick={() => select(bindMedia(row))}>
          <div className="studio-media-thumbnail"><Preview media={bindMedia(row)} thumbnail /></div>
          <strong>{row.title}</strong>
          <small>{row.media_kind === 'video' ? 'Video' : 'Image'} · {caseMediaSizeLabel(row.size_bytes)}</small>
        </button>)}
      </div>
      {library.length > pageSize && <div className="studio-media-actions">
        <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
        <span>{page + 1} / {Math.ceil(library.length / pageSize)}</span>
        <button type="button" disabled={(page + 1) * pageSize >= library.length} onClick={() => setPage(page + 1)}>Next</button>
      </div>}
    </section>}
    {media.storagePath && <div className="studio-media-details">
      <label>Title<input value={media.title} disabled={uploading} onChange={event => onChange({ ...media, title: event.target.value })} /></label>
      <small>{media.mediaKind === 'video' ? 'Video' : 'Image'} · {media.mimeType}{selected && ' · ' + selected.file_name}</small>
      {!direct && (library || !media.mediaId) && !available && <div role="alert">Media not available in this product library. Replace it or check the original account.</div>}
      {preview && available && <div className="studio-media-preview">
        <Preview key={media.storagePath} media={direct ? { ...media, mediaId: undefined } : media} />
      </div>}
    </div>}
  </section>
}
