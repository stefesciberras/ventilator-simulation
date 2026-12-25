import { DEFAULT_SUPABASE_URL } from '../src/session/defaultSupabase.ts'

export const issuer = DEFAULT_SUPABASE_URL + '/auth/v1'
const jwksUrl = issuer + '/.well-known/jwks.json'

// Only the deployment's own public signing keys are fetched. Do not send a
// bearer token to the key endpoint or accept a key from the browser.
export async function publicKeys(fetcher = fetch) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const load = () => fetcher(jwksUrl, {
      headers: { accept: 'application/json' }, redirect: 'error', signal: controller.signal,
    })
    let result = await load()
    if (result.status >= 500) {
      await result.body?.cancel()
      result = await load()
    }
    if (!result.ok) throw new Error('Public signing keys unavailable')
    const jwks = await result.json()
    const keys = Array.isArray(jwks.keys) ? jwks.keys.filter(key =>
      key?.alg === 'ES256' && key.kty === 'EC' && key.crv === 'P-256' &&
      typeof key.kid === 'string' && key.kid && !('d' in key) &&
      typeof key.x === 'string' && typeof key.y === 'string' &&
      /^[A-Za-z0-9_-]{43}$/.test(key.x) && /^[A-Za-z0-9_-]{43}$/.test(key.y)
    ).map(({ kid, kty, crv, alg, x, y }) => ({ kid, kty, crv, alg, x, y })) : []
    if (!keys.length) throw new Error('Missing public signing keys')
    return keys
  } finally {
    clearTimeout(timer)
  }
}

export async function keysForBuild(env, fetcher = fetch) {
  if (env.WORKERS_CI !== '1' || env.WORKERS_CI_BRANCH !== 'main') return []
  try {
    return await publicKeys(fetcher)
  } catch {
    // Don't break deployment of standalone simulators when the key host is
    // unreachable. The Worker can still try to retrieve keys on demand.
    console.warn('V3 signing key prefetch failed; using runtime lookup')
    return []
  }
}

export async function fetchSigningKeys(target, init) {
  if (String(target) !== jwksUrl || init?.method !== 'GET') {
    return Response.json({ message: 'Unknown signing key' }, { status: 401 })
  }
  return Response.json({ keys: await publicKeys() })
}
