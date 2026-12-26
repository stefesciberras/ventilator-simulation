import { useEffect, useRef, useState, type FormEvent } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { openMonitor, inviteUrl, readCandidate, RoomError, roomRequest, saveCandidate, type Candidate, type HostRoom, type Joined } from './simulationRoom'

const failure = (cause: unknown) => cause instanceof RoomError ? cause.message : 'Connection interrupted. Check your internet connection and try again.'
const ended = (cause: unknown) => cause instanceof RoomError && cause.status === 410

// Poll only while mounted. No overlapping requests or updates from a stale room.
function usePresence(active: boolean, update: (signal: AbortSignal) => Promise<void>, onError: (cause: unknown) => void) {
  const latest = useRef({ update, onError })
  latest.current = { update, onError }
  useEffect(() => {
    if (!active) return
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
    let controller: AbortController
    const poll = async () => {
      controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 9000)
      try {
        await latest.current.update(controller.signal)
      } catch (cause) {
        if (!disposed) latest.current.onError(cause)
      } finally {
        clearTimeout(timeout)
        if (!disposed) timer = setTimeout(poll, 5000)
      }
    }
    void poll()
    return () => {
      disposed = true
      clearTimeout(timer)
      controller.abort()
    }
  }, [active])
}

export function InstructorLobby() {
  const [room, setRoom] = useState<HostRoom | null>(null)
  const [busy, setBusy] = useState(true)
  const submitting = useRef(false)
  const [error, setError] = useState('')
  const [offline, setOffline] = useState(false)
  const [copy, setCopy] = useState('')
  const [confirm, setConfirm] = useState<'replace' | 'end' | null>(null)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let active = true
    void roomRequest<HostRoom>('resume', {}, true).then(result => {
      if (active && result.session) setRoom(result)
    }).catch(cause => { if (active) setError(failure(cause)) })
      .finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [])

  usePresence(Boolean(room && !busy), async signal => {
    if (!room) return
    const result = await roomRequest<HostRoom>('observe', { room: room.room, session: room.session, watch: room.watch }, false, signal)
    if (signal.aborted) return
    setOffline(false)
    if (room.revision !== result.revision || !result.pending) setCopy('')
    setRoom(current => current?.session === result.session
      ? { ...current, ...result, ticket: result.pending && result.revision === current.revision ? current.ticket : undefined } : current)
  }, cause => {
    if (ended(cause)) {
      setNotice('This session has ended or expired.')
      setRoom(null)
    } else setOffline(true)
  })

  async function act(action: 'start' | 'replace' | 'end') {
    if (busy || submitting.current) return
    submitting.current = true
    setBusy(true)
    setError('')
    setNotice('')
    setCopy('')
    setConfirm(null)
    try {
      const result = await roomRequest<HostRoom>(action, { session: room?.session, revision: room?.revision }, true)
      setRoom(result.session ? result : null)
      if (!result.session) setNotice('Session ended.')
      setOffline(false)
    } catch (cause) {
      setError(failure(cause))
      if (ended(cause)) setRoom(null)
    } finally { submitting.current = false; setBusy(false) }
  }

  const link = room ? inviteUrl(room) : ''
  return <section className="simulation-lobby" aria-label="Anaesth simulation session">
    <h2>Anaesth · Instructor</h2>
    <p>Open the simulator on both devices. Candidate ventilator changes are applied here and shared back. Drugs, events and the laser pointer are not linked.</p>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {!room ? <button className="lobby-primary" disabled={busy} onClick={() => void act('start')}>
      {busy ? 'Checking session…' : 'Start session'}
    </button> : <>
      <p role="status">{offline ? 'Reconnecting… Candidate status is unavailable.' :
        room.candidate ? <>Candidate connected: <strong>{room.candidate}</strong></> :
        room.pending ? 'Waiting for candidate' : 'Candidate disconnected. Create a new invitation to reconnect.'}</p>
      <button className="lobby-primary" disabled={busy || offline} onClick={() => {
        try { openMonitor(room) } catch { setError('Allow session storage in this browser to open the simulator.') }
      }}>Open connected simulator</button>
      {link && <div className="lobby-invitation">
        <QRCodeSVG value={link} size={168} marginSize={4} title="Scan to join as candidate" />
        <div>
          <p>Show this QR code or send the link to one candidate. The invitation works once.</p>
          <input aria-label="Candidate link" readOnly value={link} onFocus={event => event.currentTarget.select()} />
          <button onClick={async () => {
            try { await navigator.clipboard.writeText(link); setCopy('Link copied.') }
            catch { setCopy('Select and copy the link above.') }
          }}>Copy candidate link</button>
          {copy && <p role="status">{copy}</p>}
        </div>
      </div>}
      {!link && room.pending && <p>An invitation is already active. Replace it to get a new link here.</p>}
      <p>Session expires at {new Date(room.expires).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.</p>
      {confirm ? <div className="launch-actions">
        <p>{confirm === 'replace' ? 'Invalidate the old link and disconnect any current candidate?' : 'End this session and disconnect the candidate?'}</p>
        <button disabled={busy} onClick={() => void act(confirm)}>{confirm === 'replace' ? 'Confirm replacement' : 'Confirm end'}</button>
        <button disabled={busy} onClick={() => setConfirm(null)}>Cancel</button>
      </div> : <div className="launch-actions">
        <button disabled={busy} onClick={() => setConfirm('replace')}>Replace invitation</button>
        <button disabled={busy} onClick={() => setConfirm('end')}>End session</button>
      </div>}
    </>}
  </section>
}

const initialCandidate = typeof location !== 'undefined' && location.pathname === '/' &&
  new URLSearchParams(location.search).get('sessionMode') === 'simulation' &&
  new URLSearchParams(location.search).get('join') === '1' ? readCandidate() : null

export function CandidateLobby() {
  const [candidate, setCandidate] = useState(initialCandidate)
  const [name, setName] = useState('')
  const [connected, setConnected] = useState(false)
  const [left, setLeft] = useState(false)
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const [error, setError] = useState('')
  const [offline, setOffline] = useState(false)

  function clear() {
    saveCandidate(null)
    setCandidate(null)
    setConnected(false)
  }

  usePresence(Boolean(candidate && !candidate.ticket && !busy), async signal => {
    const result = await roomRequest<Joined>('heartbeat', { room: candidate?.room, claim: candidate?.claim }, false, signal)
    if (signal.aborted) return
    setName(result.name)
    setConnected(true)
    setOffline(false)
  }, cause => {
    if (ended(cause)) {
      clear()
      setError('The session has ended or the invitation was replaced. Ask your instructor for a new link.')
    } else setOffline(true)
  })

  async function join(event: FormEvent) {
    event.preventDefault()
    if (!candidate || busy || submitting.current || !name.trim()) return
    submitting.current = true
    setBusy(true)
    setError('')
    try {
      const result = await roomRequest<Joined>('join', { ...candidate, name: name.trim() })
      const active = { room: candidate.room, claim: candidate.claim }
      saveCandidate(active)
      setCandidate(active)
      setConnected(true)
      setName(result.name)
    } catch (cause) {
      if (ended(cause)) clear()
      setError(failure(cause))
    } finally { submitting.current = false; setBusy(false) }
  }

  async function leave() {
    if (!candidate || busy || submitting.current) return
    submitting.current = true
    setBusy(true)
    try {
      await roomRequest('leave', { room: candidate.room, claim: candidate.claim })
      setLeft(true)
      setError('')
    } catch (cause) {
      if (!ended(cause)) setError('Connection lost. The instructor will see you disconnect when the connection expires.')
    } finally {
      submitting.current = false
      clear()
      setBusy(false)
    }
  }

  return <section className="session-launcher simulation-lobby" aria-label="Anaesth candidate session">
    <h2>Anaesth · Candidate</h2>
    <p>Use the ventilator bar to change mode and settings. The instructor shares patient settings, pause and speed. Drugs and events run locally.</p>
    {error && <p role="alert">{error}</p>}
    {!candidate ? <>
      {!error && <p role="status">{left ? 'You left the session.' : 'There is no active invitation in this tab. Ask your instructor for a link.'}</p>}
      <a href="/">Return to LoppjuSIM</a>
    </> : candidate.ticket ? <form onSubmit={join}>
      <label htmlFor="candidate-name">Your name</label>
      <input id="candidate-name" autoComplete="name" value={name} onChange={event => setName(event.target.value)} maxLength={60} required />
      <button type="submit" disabled={busy || !name.trim()}>{busy ? 'Joining…' : 'Join session'}</button>
    </form> : <>
      <p role="status">{offline ? 'Reconnecting…' : connected ? <>Connected as <strong>{name}</strong></> : 'Checking your connection…'}</p>
      <button className="lobby-primary" disabled={busy || !connected || offline} onClick={() => {
        try { openMonitor(candidate) } catch { setError('Allow session storage in this browser to open the simulator.') }
      }}>Open connected simulator</button>
      <button disabled={busy} onClick={() => void leave()}>Leave session</button>
    </>}
  </section>
}
