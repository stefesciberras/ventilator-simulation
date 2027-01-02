// Private operations on separate, named objects in SESSION_V3_ROOMS. A
// reservation locates a room, but cannot itself admit a candidate.
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const validCode = value => typeof value === 'string' && /^[A-HJ-NP-Z2-9]{6}$/.test(value)
export const codeLifetime = 5 * 60_000
export const requestLifetime = 90_000
const attemptLimit = 15

export function newCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), byte => alphabet[byte & 31]).join('')
}

export async function codeDirectory(state, action, input) {
  return state.blockConcurrencyWhile(async () => {
    const now = Date.now()
    const stored = await state.storage.get('directory')
    const live = stored?.until > now ? stored : undefined
    if (action === 'lookup-code') return Response.json({ room: live?.room })
    if (action === 'reserve-code' && live) return new Response(null, { status: 409 })
    if (action === 'limit-code' && live?.count >= attemptLimit) return new Response(null, { status: 429 })
    const entry = action === 'reserve-code'
      ? { room: input.room, until: now + codeLifetime }
      : { count: (live?.count ?? 0) + 1, until: live?.until ?? now + 60_000 }
    if (!live) await state.storage.setAlarm(entry.until)
    await state.storage.put('directory', entry)
    return Response.json({ until: entry.until })
  })
}
