// One Anaesth lobby per verified instructor. No simulation state or engine imports.
const key = /^[a-f0-9]{64}$/
const roomLifetime = 2 * 60 * 60 * 1000
const lease = 45000
const reply = (value, status = 200) => Response.json(value, {
  status, headers: { 'cache-control': 'no-store' },
})
const gone = () => reply({ error: 'This session or invitation is no longer available.' }, 410)
const secret = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')
async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}
function summary(room) {
  return {
    session: room.session, expires: room.expires, revision: room.revision,
    candidate: room.candidate?.name ?? null, pending: Boolean(room.ticket),
  }
}

export class SessionV3Room {
  constructor(state) {
    this.state = state
    this.storage = state.storage
  }

  async alarm() {
    await this.state.blockConcurrencyWhile(async () => {
      const room = await this.storage.get('room')
      if (room && room.expires <= Date.now()) await this.storage.delete('room')
    })
  }

  async fetch(request) {
    const action = new URL(request.url).pathname.slice(1)
    const input = await request.json()
    // Serialize the entire read/validate/write, including the first claim.
    return this.state.blockConcurrencyWhile(async () => {
      const now = Date.now()
      let room = await this.storage.get('room')
      if (room && now >= room.expires) {
        await this.storage.delete('room')
        room = null
      }
      if (room?.candidate && room.candidate.until <= now) {
        room.candidate = null
        await this.storage.put('room', room)
      }
      if (action === 'resume' || action === 'start') {
        if (room) return reply({ ...summary(room), watch: room.watch, room: this.state.id.toString() })
        if (action === 'resume') return reply({ session: null })
        room = { session: secret(), expires: now + roomLifetime, watch: secret(), candidate: null, revision: 0 }
        await this.storage.setAlarm(room.expires)
        return this.invite(room)
      }
      if (!room) return gone()
      if (action === 'join') {
        const name = typeof input.name === 'string' ? input.name.trim() : ''
        if (!name || name.length > 60 || /[\x00-\x1f\x7f]/.test(name) ||
          typeof input.claim !== 'string' || !key.test(input.claim) ||
          typeof input.ticket !== 'string' || !key.test(input.ticket)) {
          return reply({ error: 'Check the invitation and enter a name of up to 60 characters.' }, 400)
        }
        const claim = await digest(input.claim)
        // A retry after a lost response must not consume a second slot.
        if (room.candidate?.claim === claim) return reply({ joined: true, name: room.candidate.name })
        if (!room.ticket || await digest(input.ticket) !== room.ticket) return gone()
        room.ticket = null
        room.candidate = { name, claim, until: now + lease }
        await this.storage.put('room', room)
        return reply({ joined: true, name })
      }
      if (action === 'heartbeat' || action === 'leave') {
        if (!room.candidate || typeof input.claim !== 'string' || !key.test(input.claim) ||
          await digest(input.claim) !== room.candidate.claim) return gone()
        if (action === 'leave') room.candidate = null
        else room.candidate.until = now + lease
        await this.storage.put('room', room)
        return reply(room.candidate ? { joined: true, name: room.candidate.name } : { joined: false })
      }
      if (input.session !== room.session) return gone()
      if (action === 'observe') {
        if (input.watch !== room.watch) return gone()
        return reply(summary(room))
      }
      if (action === 'replace') {
        if (input.revision !== room.revision) return reply({ error: 'The invitation changed. Check the latest session status.' }, 409)
        return this.invite(room)
      }
      if (action === 'end') {
        await this.storage.delete('room')
        await this.storage.deleteAlarm()
        return reply({ session: null })
      }
      return reply({ error: 'Unknown operation' }, 404)
    })
  }

  async invite(room) {
    const ticket = secret()
    room.revision++
    room.ticket = await digest(ticket)
    room.candidate = null
    await this.storage.put('room', room)
    return reply({ ...summary(room), watch: room.watch, room: this.state.id.toString(), ticket })
  }
}
