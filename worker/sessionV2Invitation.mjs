import { decodeV2WebSocketSecret } from '../src/session-v2/websocketAuth.mjs'

// A room capability is distinct from the deployment-wide test credentials.
// Only a digest crosses the Worker/DO boundary or is written to storage.
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
const digest = async token => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))))

export async function issueCandidateInvitation() {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)))
  const expiresAt = Date.now() + 12 * 60 * 60 * 1000
  return { token, grant: { digest: await digest(token), expiresAt } }
}

export async function authenticateSessionSocket(protocols, env) {
  const credentials = protocols.filter(p => p.startsWith('v2hex.') || p.startsWith('v2invite.'))
  if (credentials.length !== 1) return null
  const invitation = /^v2invite\.([a-f0-9]{64})$/.exec(credentials[0])
  if (invitation) return { role: 'candidate', digest: await digest(invitation[1]) }
  const presented = decodeV2WebSocketSecret(credentials[0])
  if (!presented) return null
  const matches = expected => {
    if (expected.length !== presented.length) return false
    let difference = 0
    for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ presented.charCodeAt(i)
    return difference === 0
  }
  if (matches(env.SESSION_V2_INSTRUCTOR_TOKEN)) return { role: 'instructor' }
  if (matches(env.SESSION_V2_CANDIDATE_TOKEN)) return { role: 'candidate' }
  return null
}
