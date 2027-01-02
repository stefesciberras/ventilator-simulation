import { validDisplayProfile, type MonitorProfile } from '../configuration/displayPin.mjs'
import { anaesthClockChannel, type AnaesthClock } from './anaesthClock'
import { onSessionWake } from '../core/sessionLifecycle'
import { MONITOR_LEASE_MS } from '../core/sessionV3Lease.mjs'
import type { ClockAnchor } from '../core/sessionClock.mjs'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { type AnaesthSnapshot, type SimulationSetting, validSnapshot, validSetting, settingValue, withFiSevo } from './anaesthSnapshot.mjs'
import type { MonitorPatientState } from '../edumon/types'
import { applyVentilatorRequest } from '../edumon/EdumonVentilatorControl'
import { createInterventionChannel, type ExchangeReply, type InterventionAdapter } from './interventionChannel'
import { bindSimulationDepthOverride } from '../simulationInteractionRuntime'
import { createAnaesthActions, pinAnaesthCatalogue, type AnaesthActions } from './anaesthActions'
import type { ClinicalCommand } from './clinicalTypes'
import { listEdusimActions } from '../edumon/actionLibrary'
import type { EdusimActionDefinition } from '../edumon/actionLibrary'
import { RoomError, roomRequest, type SimulationLink } from './simulationRoom'

import { candidateMonitor, type CandidateMonitor } from './candidateMonitor'
import { simulationScenario, type ScenarioFrame, type ScenarioState } from './simulationScenario'
import { createCandidateDisplayChannel, type CandidateDisplay } from './candidateDisplay'
import type { MonitorDisplayActionId } from '../core/monitorDisplayCapabilities'
import type { EdumonAlarmLimits } from '../edumon/alarmDefinitions'
import { logPublishedSettings } from '../edumon/simulationSettingsLog'
import { alarmLogRun, simulationAlarmLog, type LimitAdjustment } from '../edumon/alarmLimitLog'
import { createAlarmLimitsChannel, type AlarmLimitsReply } from './alarmLimitsChannel'
import { createTofChannel, type LinkedTof, type TofReply } from './tof'
import { createNibpChannel, type LinkedNibp, type NibpCommand, type NibpSample, type NibpState } from './nibp'

export type SimulationActions = {
  candidateDisplay?: { scope: string; generation: number; commands: CandidateDisplay['commands']; set: (id: MonitorDisplayActionId, enabled: boolean) => void }
  generation?: number
  readTime?: () => number
  localMonitor?: CandidateMonitor
  nibp?: LinkedNibp
  tof?: LinkedTof
  ready: boolean
  role: SimulationLink['role']
  actions?: AnaesthActions
  send: (command: ClinicalCommand) => void
  reset: () => Promise<boolean>
}

function applySetting(patient: MonitorPatientState, change: SimulationSetting) {
  return change.setting === 'fiSevo' ? withFiSevo(patient, change.value) : applyVentilatorRequest(patient, change)
}

type RoomDisplay = { revision: number; profile: MonitorProfile }
type Status = { displaySession?: string; displayDefaults?: RoomDisplay; scenario?: ScenarioState; scenarioBusy?: boolean; candidateDisplay?: CandidateDisplay; tof?: LinkedTof['state']; nibp?: LinkedNibp['state']; generation?: number; pendingFiSevo?: number; message: string; ready: boolean; ended?: boolean; requested?: SimulationSetting; revision?: number }
type Update = { displayDefaults?: RoomDisplay; scenario?: ScenarioState; candidateDisplay?: CandidateDisplay; alarmDefaults?: unknown; clock?: ClockAnchor; clockRequested?: boolean; clockRecovering?: boolean; clockRevision?: number; clockGeneration?: number; alarmLimits?: AlarmLimitsReply; tof?: TofReply; nibp?: NibpState; sequence: number; snapshot?: AnaesthSnapshot; interventions?: ExchangeReply }

export function useAnaesthConnection(link: SimulationLink | null, settings: AnaesthSnapshot,
  apply: (next: AnaesthSnapshot, initial: boolean) => void, pause: () => void,
  fallback: EdusimActionDefinition[], restoreTime: (at: number) => void, sampleNibp: (index: number) => NibpSample,
  alarmLimits: EdumonAlarmLimits, applyAlarmLimits: (values: EdumonAlarmLimits) => void, timing?: AnaesthClock, applyAlarmDefaults?: (pin: unknown) => void) {
  const [status, setStatus] = useState<Status>({ message: 'Connecting…', ready: false })
  const [actions, setActions] = useState<AnaesthActions>()
  const [actionMessage, setActionMessage] = useState('')
  const [, refresh] = useState(0)
  const active = useRef<ReturnType<typeof connectAnaesth> | null>(null)
  const submit = useRef<((change: SimulationSetting) => void) | null>(null)
  const requestSetting = useCallback((change: SimulationSetting) => submit.current?.(change), [])
  const completeAlarmLimit = useCallback((adjustment: LimitAdjustment) => active.current?.completeAlarmLimit(adjustment), [])
  const changeAlarmLimits = useCallback((values: EdumonAlarmLimits) => active.current?.changeAlarmLimits(values), [])
  const startTof = useCallback(() => active.current?.startTof(), [])
  const requestNibp = useCallback((command: NibpCommand) => active.current?.requestNibp(command), [])
  const onPublished = link?.role === 'instructor' ? logPublishedSettings : undefined
  const current = useRef({ settings, apply, pause, sampleNibp, alarmLimits, applyAlarmLimits, applyAlarmDefaults, onPublished, timing })
  current.current = { settings, apply, pause, sampleNibp, alarmLimits, applyAlarmLimits, applyAlarmDefaults, onPublished, timing }

  useEffect(() => {
    if (!link) return
    const connection = connectAnaesth(link, () => current.current, next => {
      setStatus(previous => previous.message === next.message && previous.ready === next.ready && previous.ended === next.ended &&
        previous.scenario === next.scenario && previous.scenarioBusy === next.scenarioBusy &&
        previous.candidateDisplay === next.candidateDisplay && previous.displayDefaults === next.displayDefaults && previous.displaySession === next.displaySession &&
        previous.tof === next.tof && previous.nibp === next.nibp && previous.generation === next.generation && previous.pendingFiSevo === next.pendingFiSevo && previous.requested === next.requested && previous.revision === next.revision
        ? previous : next)
    })
    const releaseDepth = bindSimulationDepthOverride(() => {
      if (link.role === 'instructor') connection.send({ op: 'override', target: 'anaesthesia.hypnoticEffect' })
    })
    active.current = connection
    submit.current = connection.requestSetting
    let disposed = false
    const load = async () => {
      const library = await listEdusimActions('edumon-ana').catch(() => undefined)
      if (disposed) return
      const pinned = await pinAnaesthCatalogue(library ?? fallback, library ? 'library' : 'fallback')
      if (disposed) return
      const runtime = createAnaesthActions(pinned, restoreTime, setActionMessage, () => refresh(n => n + 1))
      setActions(runtime)
      connection.attachActions({
        clinical: runtime.adapter,
        onReset: runtime.adapter.reset,
        apply: () => { throw new Error('Unsupported intervention') },
        onReceipt: result => {
          connection.scenarioReceipt(result)
          if (result.rejection || result.error) setActionMessage('Action not applied · ' + (result.rejection ?? result.error))
          else if (result.sequence) setActionMessage('')
        },
      })
    }
    void load().catch(() => { if (!disposed) setActionMessage('Unable to verify action library') })
    return () => {
      disposed = true
      releaseDepth()
      active.current = null
      submit.current = null
      connection.disconnect()
    }
  }, [link, fallback, restoreTime])
  const send = useCallback((command: ClinicalCommand) => {
    if (!active.current?.send(command)) setActionMessage('Action not sent · Check connection')
    else setActionMessage('')
  }, [])
  const reset = useCallback(async () => {
    if (link?.role !== 'instructor') {
      setActionMessage('Only the instructor can reset this simulation')
      return false
    }
    const ok = await active.current?.reset()
    if (!ok) setActionMessage('Reset not confirmed · Check connection')
    else setActionMessage('')
    return Boolean(ok)
  }, [link])
  const localMonitor = useMemo(() => link && status.generation !== undefined
    ? candidateMonitor(link.room, status.generation, link.role, status.displayDefaults, status.displaySession)
    : undefined, [link, status.generation, status.displayDefaults, status.displaySession])
  useEffect(() => {
    if (localMonitor && actions) return localMonitor.attach(actions.definitions)
  }, [localMonitor, actions])
  useEffect(() => {
    if (link?.role === 'candidate' && localMonitor && actions && status.ready && status.candidateDisplay)
      localMonitor.applyDisplay(status.candidateDisplay)
  }, [link, localMonitor, actions, status.ready, status.candidateDisplay])
  // A completed cuff may arrive before the clinical catalogue has attached.
  // Use its own verified generation for alarm recovery, not an earlier reset.
  const cuffMonitor = useMemo(() => {
    const generation = status.nibp?.generation
    if (!link || generation === undefined) return undefined
    return generation === status.generation ? localMonitor : candidateMonitor(link.room, generation, link.role)
  }, [link, status.nibp?.generation, status.generation, localMonitor])
  const simulationScenario = useMemo(() => ({
    publish: (frame: ScenarioFrame) => active.current?.publishScenario(frame) ?? false,
    grant: (state: ScenarioState, url: string | null) => active.current?.grantMedia(state, url) ?? false,
    media: (event: 'acknowledged' | 'ended' | 'retry') => active.current?.respondToMedia(event) ?? false,
    answer: (optionId: string) => active.current?.answerScenario(optionId) ?? false,
    execute: (command: ClinicalCommand) => active.current?.executeScenario(command) ?? Promise.resolve(false),
  }), [])
  if (!link) return null
  const simulation: SimulationActions = {
    candidateDisplay: link.role === 'instructor' && status.ready && status.candidateDisplay ? {
      scope: status.candidateDisplay.scope, generation: status.candidateDisplay.generation, commands: status.candidateDisplay.commands,
      set: (id, enabled) => active.current?.setCandidateDisplay(id, enabled),
    } : undefined,
    tof: { state: status.tof, start: startTof },
    nibp: { instructor: link.role === 'instructor', state: status.nibp, send: requestNibp, localMonitor: cuffMonitor },
    readTime: timing?.read, role: link.role, actions, send, reset, generation: status.generation, localMonitor, ready: status.ready,
  }
  return { ...status, simulationScenario, message: status.ready && actionMessage ? actionMessage : status.message, requestSetting, changeAlarmLimits, completeAlarmLimit, simulation }
}

// Each connection owns a single request loop and one unacknowledged update.
export function connectAnaesth(link: SimulationLink, current: () => {
  settings: AnaesthSnapshot
  apply: (next: AnaesthSnapshot, initial: boolean) => void
  pause: () => void
  sampleNibp?: (index: number) => NibpSample
  alarmLimits?: EdumonAlarmLimits
  applyAlarmLimits?: (values: EdumonAlarmLimits) => void
  applyAlarmDefaults?: (pin: unknown) => void
  timing?: AnaesthClock
  onPublished?: typeof logPublishedSettings
}, onStatus: (status: Status) => void, adapter?: InterventionAdapter) {
  // Catalogue loading must not delay the existing settings/ventilator relay.
  let interventions = adapter && createInterventionChannel(link.role, adapter)
  const timing = current().timing
  const clock = timing && anaesthClockChannel(timing)
  const controller = new AbortController()
  const { signal } = controller
  let timer: ReturnType<typeof setTimeout>
  let sequence = 0
  let writer = ''
  let sent = ''
  let pending: AnaesthSnapshot | undefined
  let published: AnaesthSnapshot | undefined
  let candidateSetting: { change: SimulationSetting; applied: AnaesthSnapshot } | undefined
  let received: AnaesthSnapshot | undefined
  let proposal: { change: SimulationSetting; base: number } | undefined
  // The native controls stay responsive. Coalesce successive slider inputs
  // before the next poll and retain only the latest value per setting.
  const queued = new Map<SimulationSetting['setting'], SimulationSetting>()
  let notice = ''
  let noticeUntil = 0
  let initial = true
  let running = false
  const instructor = link.role === 'instructor'
  const display = createCandidateDisplayChannel(instructor)
  const scenario = simulationScenario(instructor)
  const awaiting = new Map<string, (accepted: boolean) => void>()
  const initialLimits = current().alarmLimits
  const limits = initialLimits && createAlarmLimitsChannel(instructor, initialLimits,
    values => current().applyAlarmLimits?.(values), simulationAlarmLog(link))
  const tof = createTofChannel(link.role)
  const nibp = createNibpChannel(instructor ? index => current().sampleNibp?.(index) : undefined)
  let displayDefaults: RoomDisplay | undefined
  const acceptDisplay = (value?: RoomDisplay) => {
    if (!displayDefaults && value && Number.isSafeInteger(value.revision) && value.revision > 0 &&
        validDisplayProfile('anaesth', value.profile)) displayDefaults = value
  }
  let lastStatus: Status = { message: 'Connecting…', ready: false }
  const update = (message: string, ready = false, ended = false) => {
    const latest = queued.get('fiSevo') ?? proposal?.change
    const pendingFiSevo = latest?.setting === 'fiSevo' ? latest.value : undefined
    lastStatus = { message, ready, ended, displayDefaults, displaySession: displayDefaults && interventions?.session, scenario: scenario.state, scenarioBusy: scenario.busy, candidateDisplay: display.current, tof: tof.state, nibp: nibp.state, generation: interventions?.generation, pendingFiSevo, requested: proposal?.change ?? queued.values().next().value, revision: sequence }
    onStatus(lastStatus)
  }
  const stop = () => {
    running = false
    interventions?.suspend()
    clock?.suspend()
    proposal = undefined
    queued.clear()
    received = undefined
    notice = ''
    if (!instructor) current().pause()
  }
  let activeRequest: AbortController | undefined
  let restart = false
  let lastFollow = 0
  // Match the room's monitor lease, including time spent with timers frozen.
  const stale = () => Date.now() - lastFollow >= MONITOR_LEASE_MS
  const request = async <T,>(action: string, body: object, auth = false) => {
    const active = new AbortController()
    activeRequest = active
    const abort = () => active.abort()
    const timeout = setTimeout(abort, 3500)
    signal.addEventListener('abort', abort, { once: true })
    try {
      return await roomRequest<T>(action, body, auth, active.signal)
    } finally {
      activeRequest = undefined
      clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
    }
  }

  let polling = false
  async function poll() {
    if (signal.aborted || polling) return
    restart = false
    polling = true
    let delay = 700
    try {
      if (link.role === 'instructor') {
        if (!writer) {
          const result = await request<Update & { writer: string }>('attach', { session: link.session }, true)
          if (signal.aborted) return
          acceptDisplay(result.displayDefaults)
          writer = result.writer
          clock?.attach(result)
          sequence = result.sequence
          if (result.alarmDefaults) current().applyAlarmDefaults?.(result.alarmDefaults)
          limits?.receive(result.alarmLimits)
          if (result.snapshot) {
            if (!validSnapshot(result.snapshot)) throw new RoomError(409, 'Incompatible simulator settings.')
            current().apply(result.snapshot, true)
            published = result.snapshot
            sent = JSON.stringify(result.snapshot)
            return
          }
        }
        // Keep the exact payload until acknowledged, including after a lost response.
        if (!pending && JSON.stringify(current().settings) !== sent) pending = current().settings
        const next = sequence + (pending ? 1 : 0)
        const sentInterventions = interventions?.request()
        const reply = await request<Update & { candidate: string | null; change?: SimulationSetting }>('publish', {
          candidateDisplay: display.request(), scenario: scenario.request(),
          clock: clock?.publish(pending ?? current().settings, Boolean(interventions && !interventions.ready)),
          room: link.room, session: link.session, writer, sequence: next, snapshot: pending, interventions: sentInterventions, nibp: nibp.request(), tof: tof.request(),
          alarmLimits: limits?.request(),
        })
        if (signal.aborted) return
        if (reply.sequence !== next) throw new RoomError(409, 'Settings are out of date.')
        sequence = next
        clock?.acknowledge(reply)
        display.receive(reply.candidateDisplay)
        scenario.receive(reply.scenario, display.current)
        // An instructor edit during the request wins over any earlier proposal.
        if (!pending && validSetting(reply.change, current().settings) && JSON.stringify(current().settings) === sent) {
          const settings = current().settings
          const applied = { ...settings, patient: applySetting(settings.patient, reply.change) }
          candidateSetting = { change: reply.change, applied }
          current().apply(applied, false)
        }
        if (pending) {
          if (published) current().onPublished?.(alarmLogRun(link), published, pending, candidateSetting)
          published = pending
          candidateSetting = undefined
          sent = JSON.stringify(pending)
        }
        pending = undefined
        nibp.receive(reply.nibp)
        tof.receive(reply.tof)
        limits?.receive(reply.alarmLimits)
        const previousGeneration = interventions?.generation
        if (sentInterventions) interventions?.receive(reply.interventions)
        // The room clears the scripted plan even if the target did not change.
        // Match that baseline locally so the next publish cannot revive it.
        if (previousGeneration !== undefined && previousGeneration !== interventions?.generation && published?.scenarioRamp) {
          const { scenarioRamp: _, ...baseline } = published
          published = baseline
          sent = JSON.stringify(baseline)
          current().apply(baseline, false)
        }
        update(reply.candidate ? 'Connected: ' + reply.candidate : 'Waiting for candidate monitor', true)
      } else {
        if (running && stale()) {
          stop()
          update('Reconnecting… Paused')
        }
        lastFollow = Date.now()
        if (current().settings.paused || received?.paused) {
          queued.clear()
          proposal = undefined
        }
        if (!proposal && received) {
          for (const change of queued.values()) {
            queued.delete(change.setting)
            if (!validSetting(change, received) || settingValue(received, change.setting) === change.value) continue
            proposal = { change, base: sequence }
            break
          }
        }
        const outgoing = proposal
        const sentInterventions = interventions?.request()
        const startedAt = performance.now()
        const result = await request<Update & { online: boolean; pending?: boolean }>('follow', {
          clockRevision: clock?.follow(running), scenario: scenario.request(),
          room: link.room, claim: link.claim, sequence: running ? sequence : 0, ...outgoing, interventions: sentInterventions, nibp: nibp.request(), tof: tof.request(),
          alarmLimits: limits?.request(),
        })
        if (signal.aborted || restart) return
        if (stale()) {
          stop()
          update('Reconnecting… Paused')
          delay = 0
          return
        }
        if (!result.online) {
          stop()
          update('Waiting for instructor · Paused')
          return
        }
        if (result.snapshot) {
          if (!validSnapshot(result.snapshot) || result.sequence < sequence) throw new RoomError(409, 'Incompatible simulator settings.')
          received = result.snapshot
          sequence = result.sequence
        } else if (!running || result.sequence !== sequence) {
          throw new RoomError(409, 'Unable to restore the current settings.')
        }
        let rejected = false
        if (proposal && (proposal.base !== sequence || (outgoing === proposal && !result.pending))) {
          const { setting, value } = proposal.change
          const accepted = result.snapshot && settingValue(result.snapshot, setting) === value
          rejected = !accepted
          if (rejected) queued.clear()
          notice = accepted ? (setting === 'fiSevo' ? 'FiSevo ' + value + '%' : setting === 'fio2' ? 'FiO₂ ' + value + '%' : setting === 'peep' ? 'PEEP ' + value + ' cmH₂O' : 'Ventilator setting') + ' applied'
            : 'Settings changed · Try again'
          noticeUntil = Date.now() + 3000
          proposal = undefined
        }
        // Apply the clinical suffix before releasing a disconnected clock.
        // The first page may seed time; a live page only advances forwards.
        const previousGeneration = interventions?.generation
        if (sentInterventions) interventions?.receive(result.interventions)
        const reset = previousGeneration !== undefined && interventions?.generation !== previousGeneration
        if (reset && (received?.ramp || received?.scenarioRamp) && !result.snapshot) {
          const { ramp: _, scenarioRamp: __, ...baseline } = received
          received = baseline
        }
        if (clock && (result.clockRecovering || (interventions && !interventions.ready && !running))) {
          stop()
          update('Restoring simulation · Paused')
          return
        }
        if (clock && !clock.receive(result, performance.now() - startedAt, initial)) {
          update('Restoring simulation · Paused')
          return
        }
        if (received && (result.snapshot || rejected || reset)) {
          // A newer instructor edit takes precedence, including when a
          // proposal was rejected without another snapshot being returned.
          let next = received
          for (const change of queued.values()) {
            // A pending FiSevo is a slider preview, never an input to the local gas model.
            if (change.setting !== 'fiSevo' && validSetting(change, next)) next = { ...next, patient: applyVentilatorRequest(next.patient, change) }
          }
          current().apply(next, initial || !running || reset)
          initial = false
        }
        running = true
        acceptDisplay(result.displayDefaults)
        display.receive(result.candidateDisplay)
        scenario.receive(result.scenario, display.current, received?.paused)
        nibp.receive(result.nibp)
        tof.receive(result.tof, received?.paused)
        if (result.alarmDefaults) current().applyAlarmDefaults?.(result.alarmDefaults)
        limits?.receive(result.alarmLimits)
        update(proposal || queued.size ? 'Awaiting instructor…' : Date.now() < noticeUntil ? notice : 'Instructor connected', true)
      }
    } catch (cause) {
      if (signal.aborted || restart) return
      stop()
      if (cause instanceof RoomError && [401, 409, 410].includes(cause.status)) {
        update(cause.status === 410 ? 'Session ended or replaced. Return to the lobby.' : cause.message, false, true)
        interventions?.close()
        controller.abort()
      } else {
        update('Reconnecting…' + (instructor ? '' : ' Paused'))
        delay = 1500
      }
    } finally {
      polling = false
      if (!signal.aborted) timer = setTimeout(poll, restart ? 0 : delay === 700 && (interventions?.busy || nibp.busy || scenario.busy) ? 150 : delay)
    }
  }
  // Send a wake, TOF activation or result promptly, without overlapping polls.
  const wakeCandidate = () => {
    if (instructor || polling || signal.aborted) return
    clearTimeout(timer)
    timer = setTimeout(poll, 0)
  }
  if (!instructor) {
    const unsubscribe = onSessionWake(reconnect => {
      if (signal.aborted || restart || (!reconnect && !stale())) return
      stop()
      update('Reconnecting… Paused')
      if (polling) {
        // A fulfilled fetch may already be queued for delivery. Ignore it
        // even if abort arrives too late to cancel the network operation.
        restart = true
        activeRequest?.abort()
      } else wakeCandidate()
    })
    signal.addEventListener('abort', unsubscribe, { once: true })
  }
  // A Strict Mode mount/unmount must not claim the instructor channel twice.
  timer = setTimeout(poll, 0)
  return {
    get interventions() { return interventions },
    publishScenario(frame: ScenarioFrame) {
      return !signal.aborted && lastStatus.ready && Boolean(interventions?.ready) && scenario.publish(frame)
    },
    grantMedia(state: ScenarioState, url: string | null) {
      return !signal.aborted && lastStatus.ready && scenario.grant(state, url)
    },
    respondToMedia(event: 'acknowledged' | 'ended' | 'retry') {
      if (signal.aborted || current().settings.paused || !lastStatus.ready || !scenario.media(event)) return false
      wakeCandidate()
      return true
    },
    answerScenario(optionId: string) {
      if (signal.aborted || current().settings.paused || !lastStatus.ready || !scenario.answer(optionId)) return false
      wakeCandidate()
      return true
    },
    executeScenario(command: ClinicalCommand) {
      const id = instructor && !signal.aborted && lastStatus.ready && interventions?.submitClinical(command, sequence)
      if (!id) return Promise.resolve(false)
      return new Promise<boolean>(resolve => awaiting.set(id, resolve))
    },
    scenarioReceipt(result: { id?: string; sequence?: number; rejection?: string; error?: string }) {
      if (!result.id || (!result.sequence && !result.error && !result.rejection)) return
      awaiting.get(result.id)?.(Boolean(result.sequence))
      awaiting.delete(result.id)
    },
    setCandidateDisplay(id: MonitorDisplayActionId, enabled: boolean) {
      if (!signal.aborted && lastStatus.ready) display.set(id, enabled)
    },
    attachActions(next: InterventionAdapter) {
      if (!signal.aborted && !interventions) interventions = createInterventionChannel(link.role, next)
    },
    send(command: ClinicalCommand) {
      if (current().settings.paused) return
      return interventions?.submitClinical(command, sequence)
    },
    reset() { return interventions?.resetClinical() ?? Promise.resolve(false) },
    disconnect() { controller.abort(); clearTimeout(timer); interventions?.close() },
    startTof() {
      if (signal.aborted || (!instructor && current().settings.paused)) return
      const finish = tof.start()
      if (!finish) return
      wakeCandidate()
      return (reading: { count: number; ratio: number }) => {
        if (signal.aborted) return
        finish(reading)
        onStatus({ ...lastStatus, tof: tof.state })
        wakeCandidate()
      }
    },
    completeAlarmLimit(adjustment: LimitAdjustment) {
      if (!signal.aborted) limits?.complete(adjustment)
    },
    changeAlarmLimits(values: EdumonAlarmLimits) {
      if (!signal.aborted) limits?.change(values)
    },
    requestNibp(command: NibpCommand) {
      if (!signal.aborted && (instructor || !current().settings.paused)) nibp.send(command)
    },
    requestSetting(change: SimulationSetting) {
      if (instructor || signal.aborted || !running || !received || received.paused || current().settings.paused || !validSetting(change, current().settings)) return
      if (!proposal && !queued.size && settingValue(received, change.setting) === change.value) return
      queued.set(change.setting, change)
      update('Sending setting…', true)
    },
  }
}
