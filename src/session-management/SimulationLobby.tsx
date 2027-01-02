import { useEffect, useRef, useState } from 'react'
import { startSessionPresence } from '../core/sessionLifecycle'
import { organisationDefaults } from '../configuration/organisationConfiguration'
import { QRCodeSVG } from 'qrcode.react'
import { openMonitor, inviteUrl, joinInvitation, newClaim, readCandidate, requestCode, RoomError, roomRequest, saveCandidate, type Candidate, type HostRoom, type Joined } from './simulationRoom'

const failure = (cause: unknown) => cause instanceof RoomError ? cause.message : 'Connection interrupted. Check your internet connection and try again.'
const ended = (cause: unknown) => cause instanceof RoomError && cause.status === 410

// Poll only while mounted. No overlapping requests or updates from a stale room.
function usePresence(active: boolean, update: (signal: AbortSignal) => Promise<void>, onError: (cause: unknown) => void) {
  const latest = useRef({ update, onError })
  latest.current = { update, onError }
  useEffect(() => {
    if (!active) return
    return startSessionPresence(5000, signal => latest.current.update(signal),
      cause => latest.current.onError(cause), 9000)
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
  const [generating, setGenerating] = useState(false)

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
    if (room.revision !== result.revision) setCopy('')
    setRoom(current => current?.session === result.session
      ? { ...current, ...result,
        ticket: result.revision === current.revision ? current.ticket : undefined,
        code: result.codeExpires === current.codeExpires ? current.code : undefined } : current)
  }, cause => {
    if (ended(cause)) {
      setNotice('This session has ended or expired.')
      setRoom(null)
    } else setOffline(true)
  })

  async function act(action: 'start' | 'replace' | 'end' | 'approve-code' | 'decline-code') {
    if (busy || submitting.current) return
    submitting.current = true
    setBusy(true)
    setError('')
    setNotice('')
    if (action === 'replace' || action === 'end') setCopy('')
    setConfirm(null)
    try {
      const defaults = action === 'start' ? await organisationDefaults('anaesth') : undefined
      const result = await roomRequest<HostRoom>(action, {
        session: room?.session, revision: room?.revision, ...defaults,
        requestId: action === 'approve-code' || action === 'decline-code' ? room?.codeRequest : undefined,
      }, true)
      const updated = action.endsWith('-code') && room ? { ...room, ...result } : result
      setRoom(updated.session ? updated : null)
      if (!result.session) setNotice('Session ended.')
      setOffline(false)
      // Issue independently of the QR invitation. A failed lookup service
      // must not lose the usable link or require replacing the invitation.
      if (result.ticket && result.canIssueCode) void generateCode(result)
    } catch (cause) {
      setError(failure(cause))
      if (ended(cause) && !action.endsWith('-code')) setRoom(null)
    } finally { submitting.current = false; setBusy(false) }
  }

  async function generateCode(invitation: HostRoom) {
    setGenerating(true)
    setError('')
    try {
      const { session, revision } = invitation
      const pairing = await roomRequest<HostRoom>('issue-code', { session, revision }, true)
      setRoom(current => current?.session === session && current.revision === revision && current.canIssueCode
        ? { ...current, ...pairing } : current)
    } catch { setError('Unable to generate a code. Try again or use the QR code or link.') }
    finally { setGenerating(false) }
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
        room.candidate ? 'Candidate connected' :
        room.pending ? 'Waiting for candidate' : 'Candidate disconnected. Reopen the link to reconnect.'}</p>
      {room.canIssueCode && <div className="lobby-code">
        {room.code && room.codeExpires ? <>
          <p>Join code <strong>{room.code}</strong> · Expires at {new Date(room.codeExpires).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
          <p>On the tablet, select Simulation → Join with code.</p>
        </> : !room.codeRequest && <button disabled={generating || busy || offline} onClick={() => void generateCode(room)}>
          {generating ? 'Generating code…' : 'Generate join code'}
        </button>}
        {room.codeRequest && <div className="launch-actions">
          <p role="status">Check that the tablet shows <strong>{room.codeRequest}</strong> before admitting it.</p>
          <button className="lobby-primary" disabled={busy || offline} onClick={() => void act('approve-code')}>Approve candidate</button>
          <button disabled={busy || offline} onClick={() => void act('decline-code')}>Decline</button>
        </div>}
      </div>}
      <button className="lobby-primary" disabled={busy || offline} onClick={() => {
        try { openMonitor(room) } catch { setError('Allow session storage in this browser to open the simulator.') }
      }}>Open connected simulator</button>
      {link && <div className="lobby-invitation">
        <QRCodeSVG value={link} size={168} marginSize={4} title="Scan to join as candidate" />
        <div>
          <p>Send this link or QR code to one candidate. It can be reused until expiry. Opening it on another device disconnects the previous one.</p>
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
        <p>{confirm === 'replace' ? 'Invalidate the old link and code and disconnect any current candidate?' : 'End this session and disconnect the candidate?'}</p>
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
  const [code, setCode] = useState('')
  const pendingClaim = useRef<string | undefined>(undefined)
  const [attempt, setAttempt] = useState(0)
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
    if (candidate?.requestId) {
      const state = await roomRequest<{ joined?: boolean }>('code-status', candidate, false, signal)
      if (signal.aborted) return
      setOffline(false)
      if (state.joined) openMonitor({ room: candidate.room, claim: candidate.claim }, true)
      return
    }
    await roomRequest<Joined>('heartbeat', { room: candidate?.room, claim: candidate?.claim, resume: true }, false, signal)
    if (signal.aborted) return
    setConnected(true)
    setOffline(false)
  }, cause => {
    if (ended(cause)) {
      clear()
      setError(candidate?.requestId ? 'The request was declined, expired or replaced. Check with your instructor.'
        : 'The session has ended or the invitation was replaced. Ask your instructor for a new link or code.')
    } else setOffline(true)
  })

  useEffect(() => {
    if (!candidate?.ticket) return
    const controller = new AbortController()
    setError('')
    // Defer until the initial Strict Mode cleanup has run. The server also
    // accepts a retry with the same claim if a response was lost.
    const timer = setTimeout(() => {
      void joinInvitation(candidate, controller.signal).catch(cause => {
        if (controller.signal.aborted) return
        if (ended(cause)) {
          saveCandidate(null)
          setCandidate(null)
        }
        setError(failure(cause))
      })
    }, 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [candidate, attempt])

  async function joinWithCode() {
    if (busy || submitting.current || code.length !== 6) return
    submitting.current = true
    setBusy(true)
    setError('')
    setLeft(false)
    try {
      // A retry after a lost response must match the request already waiting.
      pendingClaim.current ??= newClaim()
      setCandidate(await requestCode(code, pendingClaim.current))
      pendingClaim.current = undefined
      setCode('')
    } catch (cause) { setError(failure(cause)) }
    finally { submitting.current = false; setBusy(false) }
  }

  async function cancelRequest() {
    if (!candidate?.requestId || submitting.current) return
    submitting.current = true
    setBusy(true)
    try {
      const result = await roomRequest<{ joined?: boolean }>('cancel-code', candidate)
      // Approval can cross a cancellation in transit. Honour the user's
      // cancellation even if approval won the room's serialised update.
      if (result.joined) await roomRequest('leave', { room: candidate.room, claim: candidate.claim })
      clear()
    } catch (cause) {
      if (ended(cause)) clear()
      else setError(failure(cause))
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
      {left && <p role="status">You left the session.</p>}
      <form onSubmit={event => { event.preventDefault(); void joinWithCode() }}>
        <label htmlFor="simulation-code">Enter the six-character code from your instructor</label>
        <div className="launch-actions">
          <input id="simulation-code" value={code} disabled={busy} autoComplete="off" autoCapitalize="characters"
            autoCorrect="off" spellCheck={false} required maxLength={6} placeholder="6 characters"
            onChange={event => {
              pendingClaim.current = undefined
              setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))
              setError('')
            }} />
          <button type="submit" disabled={busy || code.length !== 6}>{busy ? 'Requesting…' : 'Join'}</button>
        </div>
      </form>
      <a href="/">Return to LoppjuSIM</a>
    </> : candidate.ticket ? (
      error ? <button onClick={() => setAttempt(value => value + 1)}>Retry connection</button>
        : <p role="status">Joining simulation…</p>
    ) : candidate.requestId ? <>
      <p role="status">{offline ? 'Reconnecting…' : 'Waiting for instructor approval.'} Show this reference to your instructor: <strong>{candidate.requestId}</strong></p>
      <button disabled={busy} onClick={() => void cancelRequest()}>Cancel request</button>
    </> : <>
      <p role="status">{offline ? 'Reconnecting…' : connected ? 'Connected' : 'Checking your connection…'}</p>
      <button className="lobby-primary" disabled={busy || !connected || offline} onClick={() => {
        try { openMonitor(candidate) } catch { setError('Allow session storage in this browser to open the simulator.') }
      }}>Open connected simulator</button>
      <button disabled={busy} onClick={() => void leave()}>Leave session</button>
    </>}
  </section>
}
