// Wake the existing connection, never create a new membership. A normal
// pageshow is part of initial navigation, not a reconnect.
export function onSessionWake(wake: (reconnect: boolean) => void) {
  if (typeof window === 'undefined' || !window.addEventListener) return () => {}
  const page = typeof document === 'undefined' ? undefined : document
  const visible = () => { if (page?.visibilityState === 'visible') wake(false) }
  const restored = (event: PageTransitionEvent) => { if (event.persisted) wake(true) }
  const online = () => wake(true)
  page?.addEventListener('visibilitychange', visible)
  window.addEventListener('pageshow', restored)
  window.addEventListener('online', online)
  return () => {
    page?.removeEventListener('visibilitychange', visible)
    window.removeEventListener('pageshow', restored)
    window.removeEventListener('online', online)
  }
}

// A wake may arrive during a request. Coalesce it into one follow-up and
// suppress results from a detached session, even for non-abortable transports.
export function startSessionPresence(interval: number, update: (signal: AbortSignal) => Promise<unknown>,
  onError: (cause: unknown) => void, timeoutMs?: number) {
  let disposed = false
  let pending = false
  let timer: ReturnType<typeof setTimeout>
  let active: AbortController | undefined
  const poll = async () => {
    if (disposed || active) return
    pending = false
    active = new AbortController()
    const timeout = timeoutMs ? setTimeout(() => active?.abort(), timeoutMs) : undefined
    try {
      await update(active.signal)
    } catch (cause) {
      if (!disposed && !pending) onError(cause)
    } finally {
      clearTimeout(timeout)
      active = undefined
      if (!disposed && pending) void poll()
      else if (!disposed) timer = setTimeout(poll, interval)
    }
  }
  const unsubscribe = onSessionWake(() => {
    if (active) {
      pending = true
      active.abort()
    } else {
      clearTimeout(timer)
      void poll()
    }
  })
  void poll()
  return () => {
    disposed = true
    unsubscribe()
    clearTimeout(timer)
    active?.abort()
  }
}
