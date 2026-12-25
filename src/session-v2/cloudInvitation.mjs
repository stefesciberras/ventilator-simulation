const roomPattern = /^[a-zA-Z0-9_-]{3,80}$/
const tokenPattern = /^[a-f0-9]{64}$/

export function candidateInvitationUrl(origin, sessionId, token) {
  if (!roomPattern.test(sessionId) || !tokenPattern.test(token)) throw Error('Invalid invitation')
  const url = new URL('/edumon/ana?sessionV2Preview=1', origin)
  url.searchParams.set('cloudRoom', sessionId)
  url.hash = 'candidate=' + token
  return url.href
}

// Run once, before the simulator's history guard and React StrictMode mounts.
// Only the candidate capability is retained, and only in this browser tab.
export function consumeCandidateInvitation(browser) {
  const url = new URL(browser.location.href)
  if (url.pathname !== '/edumon/ana' || url.searchParams.get('sessionV2Preview') !== '1' ||
      !url.searchParams.has('cloudRoom')) return null
  const sessionId = url.searchParams.get('cloudRoom')
  const key = 'loppjusim-v2-candidate:' + sessionId
  const fragment = url.hash
  if (fragment) {
    url.hash = ''
    browser.history.replaceState(browser.history.state, '', url.href)
  }
  if (!roomPattern.test(sessionId)) return { sessionId: '', token: '' }
  let token = fragment.startsWith('#candidate=') ? fragment.slice(11) : ''
  try {
    if (!fragment) token = browser.sessionStorage.getItem(key) ?? ''
    else if (tokenPattern.test(token)) browser.sessionStorage.setItem(key, token)
    else browser.sessionStorage.removeItem(key)
  } catch { /* A restricted browser can still join, but reload needs the original URL. */ }
  return { sessionId, token: tokenPattern.test(token) ? token : '' }
}
