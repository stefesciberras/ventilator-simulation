import { useEffect, useMemo } from 'react'
import { signScenarioMedia } from '../caseMedia'
import type { SimulationLink } from '../session-management/simulationRoom'
import { cursor, type ScenarioState } from '../session-management/simulationScenario'
import { caseMediaLimit, caseMediaTypes } from '../session-management/scenarioMedia.mjs'
import type { ScenarioMediaContent } from '../teaching/scenario/domain'
import type { useAnaesthConnection } from '../session-management/useAnaesthConnection'
import type { StandaloneRecord } from '../teaching/scenario/standalone'
import { edumonAnaTeachingHost } from '../teaching/hosts/edumon'

type Connection = ReturnType<typeof useAnaesthConnection>

async function fetchMedia(link: Extract<SimulationLink, { role: 'candidate' }>, state: ScenarioState, signal: AbortSignal) {
  const response = await fetch('/api/session-v3/media', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ room: link.room, claim: link.claim, scenario: cursor(state) }),
    signal, cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
  })
  if (!response.ok) throw new Error('Media unavailable')
  const blob = await response.blob()
  if (!caseMediaTypes.includes(blob.type) || !blob.type.startsWith(state.view?.media?.kind + '/') ||
      !blob.size || blob.size > caseMediaLimit) throw new Error('Invalid media')
  return blob
}

export function useSimulationMedia(link: SimulationLink | null, connection: Connection,
  record: StandaloneRecord | null, media?: ScenarioMediaContent) {
  const state = connection?.scenario
  const active = Boolean(state?.view?.media && !state.view.complete && !connection?.ended)
  const ready = connection?.ready
  const ended = connection?.ended
  const busy = connection?.scenarioBusy
  const channel = connection?.simulationScenario
  const available = state?.mediaAvailable
  const visit = active && state ? JSON.stringify(cursor(state)) : undefined
  const room = link?.room

  // The host can resolve only the library item from its own committed stage.
  // Never publish the document, storage path or a signed URL in a snapshot.
  useEffect(() => {
    if (link?.role !== 'instructor' || !ready || busy || !active || !state || !record || !media ||
        available !== undefined || state.runId !== record.scope.runId || state.scope !== record.scope.learnerId ||
        state.generation !== record.scope.generation || state.visit !== record.checkpoint.visit ||
        state.revision !== record.revision || !channel) return
    let cancelled = false
    const signed = media.mediaId ? signScenarioMedia(media.mediaId, media.mediaKind, record.scope.instructorId!,
      edumonAnaTeachingHost.libraryEnvironmentId) : Promise.resolve(null)
    void signed.catch(() => null).then(url => { if (!cancelled) channel.grant(state, url) })
    return () => { cancelled = true }
  }, [link?.role, ready, busy, active, available, state, record, media, channel])

  // Only a playhead survives refresh. A new claim, reset, visit or room
  // cannot use the previous position, and no credentials are saved here.
  const key = room && link?.role === 'candidate' ? 'loppjusim:scenario:v3:playback:' + room : undefined
  useEffect(() => {
    if (!key || (!ready && !ended) || visit) return
    try { sessionStorage.removeItem(key) } catch { /* Optional recovery */ }
  }, [key, ready, ended, visit])
  return useMemo(() => {
    if (!key || !visit || !state || link?.role !== 'candidate') return undefined
    let position = 0
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null')
      if (saved?.visit === visit && Number.isFinite(saved.seconds) && saved.seconds >= 0) position = saved.seconds
    } catch { /* Optional recovery */ }
    return {
      position,
      savePosition: (seconds: number) => {
        try { sessionStorage.setItem(key, JSON.stringify({ visit, seconds })) } catch { /* Optional recovery */ }
      },
      load: (signal: AbortSignal) => fetchMedia(link, state, signal),
    }
  }, [key, visit, link?.role, link?.room])
}
