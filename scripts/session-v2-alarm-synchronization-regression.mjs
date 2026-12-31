import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { SessionEngineV2 } from '../src/session-v2/engine.mjs'
import { createAnaesthSessionAdapter } from '../src/session-v2/adapters/anaesth.mjs'
import { DEFAULT_V2_ALARM_LIMITS, withV2AlarmEvaluations } from '../src/session-v2/adapters/anaesthAlarms.mjs'
const patient={heartRate:78,systolicPressure:122,diastolicPressure:68,
 spo2:98,peripheralPerfusion:1,rhythm:'sinus',
 respiratory:{ventilatorMode:'MANUAL',spontaneousRespiratoryRate:12,spontaneousTidalVolumeMl:500,
 respiratoryRate:12,tidalVolumeMl:500,deadSpaceMl:150,fio2:.21,frcMl:2500}}
const adapter=createAnaesthSessionAdapter({initialPatient:patient})
const engine=new SessionEngineV2({sessionId:'v2-alarm-model',mode:'simulation',instructorId:'inst',adapter})
engine.join({participantId:'candidate',role:'candidate'})
engine.start('inst')
let sequence=0
const send=(who,type,payload={})=>engine.submit({id:'alarm-'+(++sequence),
 epoch:engine.snapshot.session.epoch,participantId:who,runtimeId:'main',type,payload})
const state=()=>engine.snapshot.runtimes[0].state
const entry=key=>state().alarmRuntime.evaluations.find(e=>e.key===key)
assert.deepEqual(state().alarmRuntime.limits,DEFAULT_V2_ALARM_LIMITS)
assert.equal(entry('mapLow').eligible,false,'invasive BP is hidden by default')
assert.equal(entry('nibpMapLow').eligible,false,'no cuff reading means no NIBP alarm')
assert.equal(send('candidate','alarm.display.set',{parameter:'invasiveBloodPressure',enabled:true}).accepted,false)
assert.equal(send('inst','alarm.display.set',{parameter:'invasiveBloodPressure',enabled:true,extra:1}).accepted,false)
assert.equal(send('inst','alarm.display.set',{parameter:'invasiveBloodPressure',enabled:true}).accepted,true)
assert.equal(entry('mapLow').eligible,true)
assert.equal(send('inst','patient.parameter.set',{path:'systolicPressure',value:60}).accepted,true)
assert.equal(send('inst','patient.parameter.set',{path:'diastolicPressure',value:30}).accepted,true)
assert.equal(entry('mapLow').active,true,'low MAP alarms only when invasive BP displayed')
assert.equal(send('inst','alarm.display.set',{parameter:'invasiveBloodPressure',enabled:false}).accepted,true)
assert.equal(entry('mapLow').active,false)
assert.equal(entry('mapLow').eligible,false)
assert.equal(send('candidate','monitor.nibp.measure',{mean:35}).accepted,false,'cannot forge a cuff reading')
assert.equal(send('candidate','monitor.nibp.measure',{}).accepted,true)
assert.equal(entry('nibpMapLow').active,true,'completed low cuff reading activates NIBP alarm')
const retainedReading=structuredClone(state().alarmRuntime.nibpReading)
assert.equal(retainedReading.measuredAtSimulationTime,0)
const modified={...DEFAULT_V2_ALARM_LIMITS,mapLow:20}
assert.equal(send('candidate','alarm.limits.set',modified).accepted,false)
assert.equal(send('inst','alarm.limits.set',{mapLow:20}).accepted,false,'incomplete limits rejected')
assert.equal(send('inst','alarm.limits.set',modified).accepted,true)
assert.equal(entry('nibpMapLow').active,true,'changing limits must NOT reinterpret prior cuff reading')
assert.equal(send('inst','patient.parameter.set',{path:'systolicPressure',value:122}).accepted,true)
assert.equal(send('inst','patient.parameter.set',{path:'diastolicPressure',value:68}).accepted,true)
assert.equal(entry('nibpMapLow').active,true,'continuous BP change cannot clear previous NIBP alarm')
assert.equal(send('candidate','monitor.nibp.measure',{}).accepted,true)
assert.equal(entry('nibpMapLow').active,false,'new completed reading updates NIBP alarm')
// A target change must not activate an alarm until canonical measured HR crosses the limit.
assert.equal(send('inst','patient.parameter.set',{path:'heartRate',value:40,transitionSeconds:10}).accepted,true)
assert.equal(state().patient.heartRate,40)
assert.equal(state().monitorRuntime.modelledHeartRate,78)
assert.equal(entry('heartRateLow').active,false)
for (let i=0;i<7;i++) assert.equal(send('inst','tick',{deltaMs:1000}).accepted,true)
assert.ok(state().monitorRuntime.modelledHeartRate>50)
assert.equal(entry('heartRateLow').active,false)
assert.equal(send('inst','tick',{deltaMs:1000}).accepted,true)
assert.ok(state().monitorRuntime.modelledHeartRate<50)
assert.equal(entry('heartRateLow').active,true)
assert.equal(send('inst','patient.parameter.set',{path:'heartRate',value:78,transitionSeconds:0}).accepted,true)
assert.equal(entry('heartRateLow').active,false)
assert.equal(send('inst','patient.parameter.set',{path:'heartRate',value:40,transitionSeconds:90}).accepted,false)
assert.equal(send('candidate','alarm.silence.set',{durationSeconds:60}).accepted,false)
assert.equal(send('inst','alarm.silence.set',{durationSeconds:120}).accepted,true)
assert.equal(state().alarmRuntime.silenced,true)
assert.equal(send('inst','alarm.silence.set',{durationSeconds:999}).accepted,false)
const shownHigh=withV2AlarmEvaluations({
 ...state(),
 respiratoryRuntime:{...state().respiratoryRuntime,estimatedEtCo2MmHg:75,spo2Percent:79},
 monitorRuntime:{...state().monitorRuntime,bisValue:95},
})
const find=(s,key)=>s.alarmRuntime.evaluations.find(e=>e.key===key)
assert.equal(find(shownHigh,'etco2High').active,false,'hidden EtCO2 must never alarm')
assert.equal(find(shownHigh,'bisHigh').active,false,'hidden BIS must never alarm')
assert.equal(find(shownHigh,'spo2Low').active,true,'visible SpO2 should alarm')
assert.equal(send('inst','alarm.display.set',{parameter:'capnography',enabled:true}).accepted,true)
assert.equal(send('inst','alarm.display.set',{parameter:'bis',enabled:true}).accepted,true)
const shown=withV2AlarmEvaluations({
 ...state(),
 respiratoryRuntime:{...state().respiratoryRuntime,estimatedEtCo2MmHg:75,spo2Percent:79},
 monitorRuntime:{...state().monitorRuntime,bisValue:95},
})
assert.equal(find(shown,'etco2High').active,true)
assert.equal(find(shown,'bisHigh').active,true)
assert.equal(send('inst','alarm.display.set',{parameter:'capnography',enabled:false}).accepted,true)
assert.equal(find(withV2AlarmEvaluations({
 ...state(),respiratoryRuntime:{...state().respiratoryRuntime,estimatedEtCo2MmHg:75}
}),'etco2High').active,false)
const checkpoint=engine.exportCheckpoint()
const recovered=SessionEngineV2.fromCheckpoint({checkpoint,adapter})
assert.deepEqual(recovered.snapshot.runtimes[0].state.alarmRuntime,state().alarmRuntime)
assert.deepEqual(recovered.snapshot.runtimes[0].state.display,state().display)
assert.equal(send('inst','reset').accepted,true)
assert.deepEqual(state().alarmRuntime.limits,DEFAULT_V2_ALARM_LIMITS)
assert.equal(state().alarmRuntime.nibpReading,null)
assert.equal(entry('nibpMapLow').active,false)
assert.equal(state().display.invasiveBloodPressure,false)
assert.equal(state().alarmRuntime.silenced,false)
const read=p=>readFileSync(p,'utf8')
const preview=read('src/edumon/AnaesthSessionV2Preview.tsx')
const app=read('src/edumon/EdumonApp.tsx')
const nibp=read('src/edumon/EdumonNibpControl.tsx')
const display=read('src/edumon/monitorDisplayActions.ts')
const gateway=read('worker/sessionV2Room.mjs')
const r1Renderer=read('src/edumon/AnaesthV2WaveformRenderer.tsx')
assert.ok(app.includes('v2PreviewEnabled\n              ? <AnaesthV2WaveformRenderer'), 'v2 routes ECG/ART/pleth to isolated renderer')
assert.ok(app.includes('if (freezeClock || simulationPaused || v2PreviewEnabled) return'), 'v2 must not drive parent React state at display frequency')
assert.ok(app.includes('v2PreviewEnabled ? [] : generateMonitorSamples'), 'v2 must not advance waveform generator from parent render')
assert.ok(app.includes('const canonicalElapsed = TRACE_WINDOW_SECONDS + v2RespiratoryState.simulationTime'), 'v2 parent UI must follow authoritative snapshot time')
assert.ok(!app.includes('setInterval(() => {\\n      const now = performance.now()'), 'v2 parent must not run a redundant 250 ms React clock')
assert.ok(app.includes('if (freezeClock || simulationPaused || v2PreviewEnabled) return'), 'only v1 owns the parent RAF clock')
assert.ok(r1Renderer.includes('requestAnimationFrame(tick)'), 'waveform renderer must have independent animation clock')
assert.ok(r1Renderer.includes('generateMonitorSamples(patientRef.current'), 'waveform generator must read latest patient reference')
assert.ok(r1Renderer.includes('paintTrace(canvas, samples'), 'waveforms should paint directly without per-frame React state')
assert.ok(r1Renderer.includes("const TRACES: readonly TraceSpec[]"), 'three original waveform specifications retained')
assert.ok(preview.includes('alarmCallbackRef.current({'),'v2 must publish alarm state')
assert.ok(app.includes('v2AlarmState?.evaluations'),'normal monitor alarms must follow v2 authority')
assert.ok(preview.includes('aria-label="v2 HR transition duration"'),'v2 preview must expose transition duration')
assert.ok(preview.includes('measuredHeartRate: typeof patient?.heartRate'), 'numeric HR must be derived from the same canonical projected value as alarm evaluation')
assert.ok(app.includes('v2MonitorState.measuredHeartRate'), 'v2 numeric monitor must override lagging v1 five-beat HR measurement')
assert.ok(app.includes('heartRate: Math.round(v2MonitorState.measuredHeartRate)'), 'v2 monitor must show the authoritative HR without a second smoothing window')
assert.ok(preview.includes('HR (modelled)'),'v2 preview must show modelled HR for threshold verification')
assert.ok(preview.includes('HR low alarm threshold'),'v2 preview must show the canonical low HR alarm limit')
assert.ok(app.includes('onHeartRateTransitionSecondsChange={setPatientTransitionSeconds}'),'v2 HR transition choice must be wired to instructor control')
assert.ok(nibp.includes('if (v2Reading === undefined)'),'v2 cuff completion must not write v1 local alarm state')
assert.ok(nibp.includes('onV2MeasureRef.current?.()'),'cuff completion must request canonical reading')
assert.ok(display.includes('v2DisplayAuthority'),'display toggles consume authoritative visibility')
assert.ok(gateway.includes("'monitor.nibp.measure'"),'validated cuff command through Cloudflare gateway')
assert.ok(app.includes('paused={!v2RespiratoryState.clockRunning} speed={v2RespiratoryState.clockSpeed}'), 'v2 traces must follow the cloud clock')
assert.ok(app.includes('discoverRecovery: !v2PreviewEnabled && !link'), 'V2 and linked sessions must skip local discovery')
assert.match(app, /useTeachingScenarioRuntime\(edumonScenarioAdapter, !v2PreviewEnabled && !link, standalone \? /,
  'a v1 checkpoint must not replace the v2 patient')
assert.match(app, /const standalone = !v2PreviewEnabled && !link && teachingSession.role === 'standalone' && !teachingSession.session/,
  'a linked or v2 session must not acquire Standalone scenario authority')
console.log('v2 alarm visibility, NIBP-on-measurement, limits, silence, reset/recovery and UI wiring passed')
