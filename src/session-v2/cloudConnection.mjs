// A paused room sends no periodic snapshots. Probe with a read-only resync,
// not a tick or a replay of commands. Only an authenticated welcome enables use.
export function connectCloudSession({ endpoint, sessionId, protocol, expectedRole, onState, onPacket, browser = window }) {
  let socket = null
  let timer
  let retry
  let failures = 0
  let stopped = false
  let welcomed = false
  let ready = false
  const clear = () => {
    browser.clearTimeout(timer)
    browser.clearTimeout(retry)
    const previous = socket
    socket = null
    ready = false
    previous?.close()
  }
  const stop = () => {
    stopped = true
    clear()
    browser.removeEventListener('online', wake)
    browser.removeEventListener('offline', offline)
    browser.removeEventListener('pageshow', wake)
    browser.document.removeEventListener('visibilitychange', visible)
  }
  const fail = code => {
    clear()
    if (code === 4001 || code === 4003 || code === 1002 || failures >= 5) {
      stop()
      onState('error', code === 4001 ? 'This session is connected on another tab or device.'
        : code === 4003 ? 'The invitation was replaced, expired or the session ended.'
        : 'Session unavailable. Check your internet connection and access details, then retry.')
      return
    }
    onState('reconnecting', 'Waiting for the current patient state. Commands are not replayed.')
    if (browser.navigator.onLine !== false) retry = browser.setTimeout(open, Math.min(8000, 500 * 2 ** failures++))
  }
  const probe = () => {
    if (!socket || !ready) return
    const active = socket
    browser.clearTimeout(timer)
    timer = browser.setTimeout(() => { if (socket === active) fail() }, 5000)
    try { active.send(JSON.stringify({ protocol: 2, type: 'resync', requestId: 'health' })) }
    catch { fail() }
  }
  const open = () => {
    if (stopped || socket) return
    browser.clearTimeout(retry)
    if (browser.navigator.onLine === false) return offline()
    onState(welcomed || failures ? 'reconnecting' : 'connecting', 'Waiting for the cloud session…')
    const url = new URL(endpoint)
    url.searchParams.set('sessionId', sessionId)
    let active
    try { active = socket = new browser.WebSocket(url.href, ['loppjusim-v2', protocol]) }
    catch { fail(1002); return }
    timer = browser.setTimeout(() => { if (socket === active) fail() }, 10000)
    active.onopen = () => { if (socket === active && active.protocol !== 'loppjusim-v2') fail(1002) }
    active.onclose = event => { if (socket === active) fail(event.code) }
    active.onmessage = event => {
      if (socket !== active) return
      let packet
      try { packet = JSON.parse(String(event.data)) } catch { return }
      if (packet?.protocol !== 2) return
      if (packet.type === 'welcome' || packet.type === 'snapshot') {
        if (ready && packet.type === 'welcome') return fail(1002)
        if (packet.snapshot?.session?.id !== sessionId || !packet.snapshot.runtimes?.some(r => r.id === 'main') ||
            (!ready && (packet.type !== 'welcome' || !['candidate', 'instructor'].includes(packet.role) ||
              (expectedRole && packet.role !== expectedRole)))) return fail(1002)
        if (!ready) {
          expectedRole = packet.role
          ready = welcomed = true
          failures = 0
        }
        browser.clearTimeout(timer)
        timer = browser.setTimeout(probe, 12000)
      }
      if (ready) onPacket(packet, active)
    }
  }
  function offline() {
    clear()
    onState('reconnecting', 'Internet connection lost. Waiting to reconnect…')
  }
  function wake() {
    if (socket) probe()
    else open()
  }
  function visible() { if (browser.document.visibilityState === 'visible') wake() }
  browser.addEventListener('offline', offline)
  browser.addEventListener('online', wake)
  browser.addEventListener('pageshow', wake)
  browser.document.addEventListener('visibilitychange', visible)
  open()
  return stop
}
