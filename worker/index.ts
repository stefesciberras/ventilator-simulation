import { APP_VERSION } from '../src/appVersion'
import { sessionV3Gateway } from './sessionV3Gateway'
export { SessionV3Room } from './sessionV3Room.mjs'
import { sessionV2Readiness } from './sessionV2Readiness.mjs'
import { authenticateSessionSocket } from './sessionV2Invitation.mjs'
import { SessionV2Room } from './sessionV2Room.mjs'
import { describeSessionV2GatewayError } from './sessionV2ErrorDiagnostics.mjs'
export { LocalPairingRoom } from './localPairing.mjs'
export { SessionV2Room } from './sessionV2Room.mjs'

type V2Env = {
  SESSION_V2_ROOMS?: {
    idFromName: (name: string) => unknown
    get: (id: unknown) => { fetch: (request: Request) => Promise<Response> }
  }
  SESSION_V3_ROOMS?: {
    idFromName: (name: string) => { toString(): string }
    idFromString: (id: string) => { toString(): string }
    get: (id: unknown) => { fetch: (request: Request) => Promise<Response> }
  }
  LOCAL_PAIRING_ROOMS?: V2Env['SESSION_V2_ROOMS']
  SESSION_V2_EXPERIMENTAL?: string
  SESSION_V2_INSTRUCTOR_TOKEN?: string
  SESSION_V2_CANDIDATE_TOKEN?: string
}

export default {
  async fetch(request: Request, env: V2Env): Promise<Response> {
    const url = new URL(request.url)

    if (url.pathname.startsWith('/api/session-v3/')) {
      return sessionV3Gateway(request, env.SESSION_V3_ROOMS)
    }

    if (url.pathname.startsWith('/api/local-pairing/')) {
      const roomId = url.pathname.slice('/api/local-pairing/'.length)
      if (!/^[a-f0-9]{64}$/.test(roomId)) return new Response('Invalid pairing ID', { status: 400 })
      if (request.headers.get('Origin') && request.headers.get('Origin') !== url.origin) return new Response('Forbidden', { status: 403 })
      if (!env.LOCAL_PAIRING_ROOMS) return new Response('Automatic pairing unavailable', { status: 503 })
      const stub = env.LOCAL_PAIRING_ROOMS.get(env.LOCAL_PAIRING_ROOMS.idFromName(roomId))
      return stub.fetch(request)
    }

    if (url.pathname === '/api/build' && request.method === 'GET') {
      return Response.json({ version: APP_VERSION }, { headers: { 'cache-control': 'no-store, max-age=0' } })
    }

    if (url.pathname === '/api/health') {
      return Response.json({
        ok: true,
        service: 'ventilator-simulation',
        version: '0.1.0',
      })
    }

    if (url.pathname === '/api/session-v2/status') {
      // Public diagnostics contain NO credential values or token-derived
      // information. Feature remains disabled until all requirements exist.
      return Response.json(sessionV2Readiness(env), {
        headers: { 'cache-control': 'no-store' },
      })
    }

    if (url.pathname === '/api/session-v2/ws') {
      // This opt-in gateway must not be enabled until secrets and
      // Cloudflare Durable Object binding are configured explicitly.
      if (!sessionV2Readiness(env).ready) {
        return new Response('Not found', { status: 404 })
      }
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('WebSocket required', { status: 426 })
      }
      const sessionId = url.searchParams.get('sessionId') ?? ''
      if (!/^[a-zA-Z0-9_-]{3,80}$/.test(sessionId)) return new Response('Invalid session', { status: 400 })

      // Browser WebSocket APIs cannot set Authorization headers. Test
      // secrets travel in the Sec-WebSocket-Protocol header over WSS,
      // never in query strings or persistent URLs.
      const offeredProtocols = (request.headers.get('Sec-WebSocket-Protocol') ?? '')
        .split(',').map(value => value.trim())
      // Browser clients require a selected offered subprotocol in the 101
      // response. Never echo the credential-bearing protocol in the response.
      if (!offeredProtocols.includes('loppjusim-v2')) {
        return new Response('Missing loppjusim-v2 protocol', { status: 400 })
      }
      if (request.headers.get('Origin') && request.headers.get('Origin') !== url.origin) {
        return new Response('Forbidden', { status: 403 })
      }
      const auth = await authenticateSessionSocket(offeredProtocols, env)
      if (!auth) return new Response('Unauthorized', { status: 401 })
      const headers = new Headers(request.headers)
      // Remove untrusted role headers and substitute identity assigned by
      // the Worker after verification. DO binding cannot be called directly.
      headers.delete('x-v2-invitation-digest')
      if (auth.digest) headers.set('x-v2-invitation-digest', auth.digest)
      headers.set('x-v2-verified-role', auth.role)
      headers.set('x-v2-session-id', sessionId)
      headers.set('x-v2-selected-protocol', 'loppjusim-v2')
      // Strip the credential and forward only the public protocol so the
      // Durable Object can negotiate it without exposing the secret.
      headers.set('Sec-WebSocket-Protocol', 'loppjusim-v2')
      // Preserve the original Worker WebSocket upgrade request, including
      // runtime-specific handshake state, when creating the internal request.
      const internalRequest = new Request(request, { headers })
      const id = env.SESSION_V2_ROOMS.idFromName(sessionId)
      try {
        const response = await env.SESSION_V2_ROOMS.get(id).fetch(internalRequest)
        if (response.status !== 101 && response.status !== 409) {
          console.error('session-v2 durable-object upgrade returned non-101', {
            status: response.status,
          })
        }
        return response
      } catch (error) {
        // Never log a credential, request headers or the encoded protocol.
        console.error('session-v2 durable-object upgrade failed',
          describeSessionV2GatewayError(error, [env.SESSION_V2_INSTRUCTOR_TOKEN,
            env.SESSION_V2_CANDIDATE_TOKEN]))
        return new Response('Session authority unavailable', { status: 503 })
      }
    }

    return new Response(null, { status: 404 })
  },
}
