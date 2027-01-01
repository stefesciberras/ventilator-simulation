export type TofReading = { count: number; ratio: number }
type Observation = { scope: string; revision: number; reading?: TofReading }
export type TofReply = Observation & { startedAt?: number; now?: number; complete?: boolean }
export type TofDisplay = { scope: string; reading?: TofReading; highlightUntil?: number }
export type LinkedTof = { state?: TofDisplay; start: () => ((reading: TofReading) => void) | undefined }

const valid = (r?: TofReading) => r && Number.isInteger(r.count) && r.count >= 0 && r.count <= 4 &&
  Number.isFinite(r.ratio) && r.ratio >= 0 && r.ratio <= 1 && (r.count === 4 || r.ratio === 0)

// Only completed observations are saved. A refresh must never stimulate
// again, replay a highlight or replace a newer private instructor reading.
export function tofStorage(role: 'standalone' | 'candidate' | 'instructor', scope = '') {
  const key = 'loppjusim-tof-' + role
  return {
    load() {
      try {
        const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null')
        if (saved?.scope === scope && valid(saved.reading) &&
            Number.isSafeInteger(saved.seen) && saved.seen >= 0) {
          return { reading: saved.reading as TofReading, seen: saved.seen as number }
        }
      } catch { /* Tab storage can be disabled or corrupt. */ }
    },
    save(reading: TofReading, seen = 0) {
      try { sessionStorage.setItem(key, JSON.stringify({ scope, reading, seen })) }
      catch { /* Keep the live display working without storage. */ }
    },
    clear() {
      try { sessionStorage.removeItem(key) } catch { /* Storage unavailable. */ }
    },
  }
}

export function createTofChannel(role: 'candidate' | 'instructor') {
  let state: TofDisplay | undefined
  let pending: Observation | undefined
  let revision = 0
  let seen = 0
  let storage: ReturnType<typeof tofStorage>
  const show = (reading: TofReading) => {
    state = { ...state!, reading }
    storage.save(reading, seen)
  }
  return {
    get state() { return state },
    request() { return pending ?? true },
    receive(reply?: TofReply, paused = false) {
      if (paused && pending && reply && pending.revision > reply.revision) pending = undefined
      if (!reply) return
      const initial = state?.scope !== reply.scope
      if (initial) {
        storage = tofStorage(role, reply.scope)
        const saved = storage.load()
        state = { scope: reply.scope, reading: saved?.reading }
        seen = saved?.seen ?? 0
        revision = 0
        pending = undefined
      }
      if (reply.revision < revision) return
      if (role === 'candidate') {
        revision = reply.revision
        if (pending && (revision > pending.revision || (revision === pending.revision && reply.complete))) {
          pending = undefined
        }
        return
      }
      if (reply.revision > revision && !initial && reply.startedAt !== undefined &&
          reply.now !== undefined && reply.now - reply.startedAt < 2000) {
        state = { ...state!, highlightUntil: performance.now() + 2000 }
      }
      revision = reply.revision
      if (revision > seen && valid(reply.reading)) {
        seen = revision
        show(reply.reading!)
      }
    },
    start() {
      if (!state) return
      const scope = state.scope
      const press = { scope, revision: Math.max(revision, pending?.revision ?? 0) + 1 }
      if (role === 'candidate') pending = press
      return (reading: TofReading) => {
        if (state?.scope !== scope) return
        show(reading)
        if (pending === press) pending = { ...press, reading }
      }
    },
  }
}
