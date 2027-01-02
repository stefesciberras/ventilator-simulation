import { displayFor, validDisplayPin } from '../src/configuration/displayPin.mjs'
import { validMonitorPin } from '../src/configuration/monitorPin.mjs'
import { MONITOR_LEASE_MS as instructorLease } from '../src/core/sessionV3Lease.mjs'
import { readClock, recordClock, validClockRequest } from './sessionV3Clock.mjs'
import { validCode, codeDirectory, requestLifetime } from './sessionV3Codes.mjs'
import { exchange, fenceInterventions, validExchange } from './sessionV3Interventions.mjs'
import { exchangeAlarmLimits, validAlarmExchange } from './sessionV3AlarmLimits.mjs'
import { exchangeTof, validTof } from './sessionV3Tof.mjs'
import { publishScenario, followScenario, scenarioSettings, validScenario, same } from './sessionV3Scenario.mjs'
import { publishDisplay, validDisplayRequest } from './sessionV3Display.mjs'
import { exchangeNibp, validNibp } from './sessionV3Nibp.mjs'
import { validSnapshot, validSetting, settingValue } from '../src/session-management/anaesthSnapshot.mjs'
const key = /^[a-f0-9]{64}$/
const roomLifetime = 2 * 60 * 60 * 1000
const lease = 45000
// Bound replay protection per invitation without ever forgetting a displaced
// claim while its ticket can still be presented.
const maxDisplacedClaims = 256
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
    candidate: room.candidate?.name ?? null, pending: Boolean(room.ticket && !room.candidate),
    codeRequest: room.pairing?.request?.id ?? null,
    codeExpires: room.pairing?.until ?? null,
    canIssueCode: !room.candidate && !room.reconnectClaim,
  }
}

// Both invitation types enter the same candidate lifecycle. Only a QR/link
// join may displace a different claim. Code approval checks vacancy first.
function admit(room, claim, now) {
  if (room.displacedClaims?.includes(claim)) return gone()
  if (room.candidate?.claim === claim) {
    room.candidate.until = now + lease
    return
  }
  const previous = room.candidate?.claim ?? room.reconnectClaim ?? room.leftClaim
  if (previous && previous !== claim) {
    room.displacedClaims ??= []
    if (room.displacedClaims.length >= maxDisplacedClaims)
      return reply({ error: 'Ask your instructor to replace the invitation.' }, 429)
    room.displacedClaims.push(previous)
  }
  fenceInterventions(room, 'candidate')
  if (previous !== claim) { delete room.candidateDisplay; delete room.scenario }
  room.candidate = { name: 'Candidate', claim, until: now + lease }
  delete room.reconnectClaim
  delete room.leftClaim
  delete room.pairing
}

export class SessionV3Room {
  constructor(state) {
    this.state = state
    this.storage = state.storage
  }

  async alarm() {
    await this.state.blockConcurrencyWhile(async () => {
      const room = await this.storage.get('room')
      if (room && room.expires <= Date.now()) {
        this.grant = undefined
        await this.storage.delete('room')
      }
      const directory = await this.storage.get('directory')
      if (directory && directory.until <= Date.now()) await this.storage.delete('directory')
    })
  }

  async fetch(request) {
    const action = new URL(request.url).pathname.slice(1)
    const input = await request.json()
    if (['reserve-code', 'lookup-code', 'limit-code'].includes(action))
      return codeDirectory(this.state, action, input)
    if (action === 'media') {
      const cursor = input.scenario
      if (!cursor || !validScenario({ ...cursor, media: 'retry' }, false) ||
          Object.keys(cursor).length !== 4 || Object.keys(input).some(k => !['room','claim','scenario'].includes(k)))
        return reply({ error: 'Invalid scenario media request.' }, 400)
    } else if (input.scenario !== undefined && (!['publish', 'follow'].includes(action) || !validScenario(input.scenario, action === 'publish')))
      return reply({ error: 'Invalid scenario request.' }, 400)
    if (input.candidateDisplay !== undefined && (action !== 'publish' || !validDisplayRequest(input.candidateDisplay)))
      return reply({ error: 'Invalid candidate display request.' }, 400)
    if (input.displayDefaults !== undefined && (action !== 'start' || !validDisplayPin('anaesth', input.displayDefaults)))
      return reply({ error: 'Invalid display defaults' }, 400)
    if (input.alarmDefaults !== undefined && (action !== 'start' || !validMonitorPin('anaesth', input.alarmDefaults)))
      return reply({ error: 'Invalid alarm defaults.' }, 400)
    if (!validClockRequest(action, input)) return reply({ error: 'Invalid clock request.' }, 400)
    if (input.interventions !== undefined && (!['publish', 'follow'].includes(action) ||
        !validExchange(input.interventions, action === 'publish'))) return reply({ error: 'Invalid intervention exchange.' }, 400)
    if (input.nibp !== undefined && (!['publish', 'follow'].includes(action) ||
        !validNibp(input.nibp, action === 'publish'))) return reply({ error: 'Invalid NIBP request.' }, 400)
    if (input.tof !== undefined && (!['follow', 'publish'].includes(action) ||
        (input.tof !== true && (action !== 'follow' || !validTof(input.tof)))))
      return reply({ error: 'Invalid TOF observation.' }, 400)
    if (input.alarmLimits !== undefined && (!['follow', 'publish'].includes(action) ||
        !validAlarmExchange(input.alarmLimits))) return reply({ error: 'Invalid alarm limits.' }, 400)
    // Serialize the entire read/validate/write, including the first claim.
    return this.state.blockConcurrencyWhile(async () => {
      const now = Date.now()
      let room = await this.storage.get('room')
      if (room && now >= room.expires) {
        this.grant = undefined
        await this.storage.delete('room')
        room = null
      }
      if (room?.pairing?.until <= now || room?.pairing?.request?.until <= now) {
        if (room.pairing.until <= now) delete room.pairing
        else delete room.pairing.request
        await this.storage.put('room', room)
      }
      if (room?.candidate && room.candidate.until <= now) {
        // Expire presence and any outstanding change, not the last tab's
        // ability to resume. A new join or replacement invalidates this digest.
        fenceInterventions(room, 'candidate')
        room.reconnectClaim = room.candidate.claim
        room.candidate = null
        await this.storage.put('room', room)
      }
      if (action === 'resume' || action === 'start') {
        if (room) return reply({ ...summary(room), watch: room.watch, room: this.state.id.toString(), code: room.pairing?.code })
        if (action === 'resume') return reply({ session: null })
        this.grant = undefined
        room = { session: secret(), expires: now + roomLifetime, watch: secret(), candidate: null, revision: 0 }
        if (input.displayDefaults) room.displayDefaults = input.displayDefaults
        if (input.alarmDefaults) {
          room.alarmDefaults = input.alarmDefaults
          room.alarmLimits = { revision: 1, values: room.alarmDefaults.limits }
        }
        await this.storage.setAlarm(room.expires)
        return this.invite(room)
      }
      if (!room) return gone()
      if (action === 'join') {
        if (typeof input.claim !== 'string' || !key.test(input.claim) ||
          typeof input.ticket !== 'string' || !key.test(input.ticket)) {
          return reply({ error: 'Check the invitation link.' }, 400)
        }
        if (!room.ticket || await digest(input.ticket) !== room.ticket) return gone()
        const claim = await digest(input.claim)
        const rejected = admit(room, claim, now)
        if (rejected) return rejected
        if (!room.scenario) this.grant = undefined
        await this.storage.put('room', room)
        return reply({ joined: true, name: room.candidate.name })
      }
      if (['request-code', 'code-status', 'cancel-code'].includes(action))
        return this.candidateCode(room, action, input, now)
      if (action === 'media') {
        // A read never joins, renews a lease, restores a suspended tab or changes state.
        if (typeof input.claim !== 'string' || !key.test(input.claim) || !room.candidate || await digest(input.claim) !== room.candidate.claim ||
            !(room.candidate.monitorUntil > now) || !(room.controller?.until > now) ||
            !same(input.scenario, room.scenario)) return gone()
        const delivery = this.delivery(room, now)
        if (!delivery?.url) return reply({ error: 'Media unavailable.' }, 404)
        // This response is internal to the gateway. Never forward the signed URL to a client.
        return reply({ url: delivery.url, kind: room.scenario.view.media.kind })
      }
      if (action === 'heartbeat' || action === 'leave' || action === 'follow') {
        if (typeof input.claim !== 'string' || !key.test(input.claim)) return gone()
        const claim = await digest(input.claim)
        if (!room.candidate && room.reconnectClaim === claim) {
          if (action === 'heartbeat' && input.resume !== true) return gone()
          // A suspended tab may explicitly leave without first coming online.
          if (action !== 'leave') room.candidate = { name: 'Candidate', claim, until: now + lease }
          delete room.reconnectClaim
        } else if (room.candidate?.claim !== claim) return gone()
        let interventions, nibp, tof, alarmLimits, scenario
        if (action === 'follow') {
          if (room.candidate.monitorUntil <= now || room.controller?.until <= now) {
            delete room.candidate.change
            delete room.candidate.alarmLimits
            fenceInterventions(room, 'candidate')
          }
          room.candidate.monitorUntil = now + instructorLease
          if (input.change !== undefined) {
            if (!validSetting(input.change, room.snapshot) || input.snapshot !== undefined || input.writer !== undefined)
              return reply({ error: 'Invalid ventilator setting for this mode.' }, 400)
            // A request is only valid for the exact patient revision shown on
            // the candidate monitor. The candidate never writes the snapshot.
            if (!room.snapshot?.paused && room.controller?.until > now && input.base === room.sequence &&
                settingValue(room.snapshot, input.change.setting) !== input.change.value)
              room.candidate.change ??= input.change
          }
          if (room.controller?.until > now) {
            // Ask for a fresh measurement on the next existing instructor
            // exchange. Until then a returning follower uses the last anchor.
            if (input.clockRevision === 0) room.clockRequested = true
            interventions = exchange(room, input.interventions, 'candidate')
            const delivery = this.delivery(room, now)
            if (input.scenario?.media === 'retry' && same(room.scenario, input.scenario) && delivery?.url === null)
              this.grant = undefined
            scenario = followScenario(room, input.scenario, delivery)
            if (scenario?.view?.media) scenario.mediaAvailable = this.grant && Boolean(this.grant.url)
            nibp = exchangeNibp(room, room.snapshot?.paused && input.nibp ? { revision: input.nibp.revision } : input.nibp, now)
            if (input.tof) tof = exchangeTof(room, input.tof, now, false)
            alarmLimits = exchangeAlarmLimits(room, input.alarmLimits, false)
          }
        }
        if (action === 'leave') {
          fenceInterventions(room, 'candidate')
          room.leftClaim = claim
          delete room.candidateDisplay
          delete room.scenario
          this.grant = undefined
          room.candidate = null
        } else room.candidate.until = now + lease
        await this.storage.put('room', room)
        if (action === 'follow') {
          const online = Boolean(room.controller?.until > now)
          const clockRecovering = input.clockRevision !== undefined ? room.controller?.restoringClock : undefined
          return reply({ online, scenario, interventions, nibp, tof, alarmLimits, clockRecovering,
            candidateDisplay: online && room.candidateDisplay?.revision ? room.candidateDisplay : undefined,
            displayDefaults: room.displayDefaults && { revision: room.displayDefaults.revision, profile: displayFor(room.displayDefaults, 'candidate') },
            alarmDefaults: input.alarmLimits?.revision === 0 ? room.alarmDefaults : undefined,
            clock: online && !clockRecovering && input.clockRevision !== undefined &&
              input.clockRevision !== room.clock?.revision ? readClock(room, now) : undefined,
            sequence: room.sequence ?? 0,
            pending: input.change ? Boolean(online && room.candidate.change &&
              room.candidate.change.setting === input.change.setting && room.candidate.change.value === input.change.value) : undefined,
            snapshot: online && room.sequence !== input.sequence ? room.snapshot : undefined })
        }
        return reply(room.candidate ? { joined: true, name: room.candidate.name } : { joined: false })
      }
      if (input.session !== room.session) return gone()
      if (['issue-code', 'approve-code', 'decline-code'].includes(action))
        return this.instructorCode(room, action, input, now)
      if (action === 'attach') {
        // Only a freshly verified instructor can open the control channel. A
        // new page fences the previous controller without resetting the patient.
        fenceInterventions(room, 'instructor')
        const writer = secret()
        room.controller = { writer: await digest(writer), until: 0 }
        // An old running anchor must not be projected through an instructor
        // outage, even if a settings poll arrives before clinical recovery.
        if (room.clock) room.controller.restoringClock = true
        if (room.candidate) {
          delete room.candidate.change
          delete room.candidate.alarmLimits
        }
        // A new controller also fences requests issued against the old page.
        if (room.snapshot) room.sequence++
        await this.storage.put('room', room)
        return reply({ writer, alarmDefaults: room.alarmDefaults,
          displayDefaults: room.displayDefaults && { revision: room.displayDefaults.revision, profile: displayFor(room.displayDefaults, 'instructor') }, clock: readClock(room, now, true), sequence: room.sequence ?? 0, snapshot: room.snapshot, alarmLimits: room.alarmLimits })
      }
      if (action === 'publish') {
        if (!room.controller || typeof input.writer !== 'string' || !key.test(input.writer) ||
            await digest(input.writer) !== room.controller.writer) return gone()
        const sequence = room.sequence ?? 0
        if (input.snapshot !== undefined) {
          if (!validSnapshot(input.snapshot)) return reply({ error: 'Invalid simulator settings.' }, 400)
          if (input.sequence !== sequence + 1) {
            // An acknowledged update may have lost its response in transit.
            if (input.sequence !== sequence || JSON.stringify(room.snapshot) !== JSON.stringify(input.snapshot))
              return reply({ error: 'Settings are out of date. Reopen the simulator.' }, 409)
          } else {
            scenarioSettings(room, input.snapshot, now)
            if (room.candidate) delete room.candidate.change
            room.snapshot = input.snapshot
            room.sequence = input.sequence
          }
        } else if (!room.snapshot || input.sequence !== sequence) {
          return reply({ error: 'Settings are out of date. Reopen the simulator.' }, 409)
        }
        if (room.candidate && (room.controller.until <= now || room.candidate.monitorUntil <= now)) {
          delete room.candidate.change
          delete room.candidate.alarmLimits
        }
        if (room.controller.until && room.controller.until <= now) fenceInterventions(room, 'instructor')
        if (room.candidate?.monitorUntil <= now) fenceInterventions(room, 'candidate')
        room.controller.until = now + instructorLease
        const interventions = exchange(room, input.interventions, 'instructor')
        const candidateDisplay = publishDisplay(room, input.candidateDisplay, now)
        const scenario = publishScenario(room, input.scenario, now)
        const grant = input.scenario
        if (grant?.mediaUrl !== undefined && scenario?.view?.media && !scenario.view.complete &&
            same(grant, scenario) && grant.revision === scenario.revision && room.candidate?.monitorUntil > now) {
          const { scope, generation, runId, visit } = grant
          this.grant = { cursor: { scope, generation, runId, visit }, url: grant.mediaUrl, expires: now + 240000 }
        }
        const delivery = this.delivery(room, now)
        if (scenario?.view?.media) scenario.mediaAvailable = delivery && Boolean(delivery.url)
        // A reset is a generation boundary, even when the target itself is
        // unchanged. A new monitor must never recover a pre-reset ramp.
        if (interventions?.reset) {
          delete room.snapshot.ramp
          delete room.snapshot.scenarioRamp
        }
        recordClock(room, input.clock, now)
        const nibp = exchangeNibp(room, room.snapshot?.paused && input.nibp ? { revision: input.nibp.revision } : input.nibp, now)
        const tof = input.tof ? exchangeTof(room, undefined, now, true) : undefined
        const alarmLimits = exchangeAlarmLimits(room, input.alarmLimits, true)
        await this.storage.put('room', room)
        return reply({ sequence: room.sequence, scenario, interventions, nibp, tof, alarmLimits, candidateDisplay,
          clockRevision: room.clock?.revision, clockRequested: room.clockRequested,
          clockGeneration: input.clock !== undefined || room.clock || room.clockRequested ? room.interventions?.generation ?? 0 : undefined,
          candidate: room.candidate?.monitorUntil > now ? room.candidate.name : null,
          change: room.candidate?.monitorUntil > now ? room.candidate.change : undefined })
      }
      if (action === 'observe') {
        if (input.watch !== room.watch) return gone()
        return reply(summary(room))
      }
      if (action === 'replace') {
        if (input.revision !== room.revision) return reply({ error: 'The invitation changed. Check the latest session status.' }, 409)
        return this.invite(room)
      }
      if (action === 'end') {
        this.grant = undefined
        await this.storage.delete('room')
        await this.storage.deleteAlarm()
        return reply({ session: null })
      }
      return reply({ error: 'Unknown operation' }, 404)
    })
  }

  async candidateCode(room, action, input, now) {
    const unavailable = () => reply({ error: 'This code or request is no longer available. Ask your instructor for a new code.' }, 410)
    if (typeof input.claim !== 'string' || !key.test(input.claim)) return unavailable()
    const claim = await digest(input.claim)
    const pairing = room.pairing
    if (action === 'request-code') {
      if (!pairing || pairing.code !== input.code || room.candidate || room.reconnectClaim ||
          room.displacedClaims?.includes(claim) || room.leftClaim === claim) return unavailable()
      if (pairing.request && pairing.request.claim !== claim)
        return reply({ error: 'Another tablet is waiting. Ask your instructor to check the request.' }, 409)
      if (!pairing.request) {
        pairing.request = { id: secret().slice(0, 8).toUpperCase(), claim, until: Math.min(pairing.until, now + requestLifetime) }
        await this.storage.put('room', room)
      }
      return reply({ room: this.state.id.toString(), requestId: pairing.request.id })
    }
    if (room.candidate?.claim === claim || room.reconnectClaim === claim)
      return reply({ joined: true })
    if (!pairing?.request || pairing.request.claim !== claim || pairing.request.id !== input.requestId)
      return unavailable()
    if (action === 'cancel-code') {
      delete pairing.request
      await this.storage.put('room', room)
      return reply({ cancelled: true })
    }
    return reply({ waiting: true })
  }

  async instructorCode(room, action, input, now) {
    if (room.revision !== input.revision || room.candidate || room.reconnectClaim)
      return reply({ error: 'The invitation or candidate changed. Check the current session.' }, 409)
    if (action === 'issue-code') {
      if (!validCode(input.code) || !Number.isSafeInteger(input.until) || input.until <= now) return gone()
      room.pairing = { code: input.code, until: Math.min(room.expires, input.until) }
    } else {
      const request = room.pairing?.request
      if (!request || request.id !== input.requestId)
        return reply({ error: 'The request has changed or expired. Check the tablet again.' }, 409)
      if (action === 'approve-code') {
        const rejected = admit(room, request.claim, now)
        if (rejected) return rejected
        if (!room.scenario) this.grant = undefined
      } else delete room.pairing.request
    }
    await this.storage.put('room', room)
    return reply({ ...summary(room), code: room.pairing?.code })
  }

  // A grant belongs to this live room instance, never to the durable record.
  // An eviction, new visit or expired grant requests a fresh instructor lookup.
  delivery(room, now) {
    const state = room.scenario
    if (!state?.view?.media || state.view.complete || !same(this.grant?.cursor, state) ||
        state.scope !== room.candidateDisplay?.scope || state.generation !== room.candidateDisplay?.generation ||
        this.grant.expires <= now) this.grant = undefined
    return this.grant
  }

  async invite(room) {
    this.grant = undefined
    const ticket = secret()
    room.revision++
    room.ticket = await digest(ticket)
    delete room.reconnectClaim
    delete room.leftClaim
    delete room.displacedClaims
    delete room.pairing
    delete room.candidateDisplay
    delete room.scenario
    fenceInterventions(room, 'candidate')
    room.candidate = null
    await this.storage.put('room', room)
    return reply({ ...summary(room), watch: room.watch, room: this.state.id.toString(), ticket })
  }
}
