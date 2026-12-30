import fs from 'node:fs'

const read = (path) => fs.readFileSync(path, 'utf8')
const assert = (condition, message) => {
  if (!condition) {
    console.error(`EDUMON common regression: ${message}`)
    process.exitCode = 1
  }
}

const app = read('src/edumon/EdumonApp.tsx')
const modules = read('src/edumon/modules.ts')
const profile = read('src/edumon/commonMonitorProfile.ts')
const monitorEngine = read('src/edumon/monitorEngine.ts')
const respiratoryRuntime = read('src/edumon/respiratoryPhysiology.ts')
const workspace = read('src/edumon/EdumonWorkspacePanel.tsx')
const capnography = read('src/edumon/EdumonCapnographySurface.tsx')
const temperature = read('src/edumon/EdumonTemperatureSurface.tsx')
const ventilator = read('src/edumon/EdumonVentilatorControl.tsx')
const desktopLayout = read('src/edumon/edumon-console-parity.css')
const workspaceShell = read('src/components/SimulationWorkspaceShell.tsx')
const rows = read('src/edumon/edumon-monitor-row-alignment.css')
const mobile = read('src/edumon/mobile-display-fixes.css')
const sharedRows = read('src/components/MonitorRows.css')
const mv = read('src/App.tsx')
assert(app.includes('edumon-monitor-body monitor-rows') &&
  sharedRows.includes('grid-template-rows: subgrid') && sharedRows.includes('grid-template-rows: var(--monitor-tracks)'),
  'Anaesth and ITU must use the shared row tracks instead of measuring numeric tiles')
assert(!mv.includes('monitor-rows') && !mv.includes('mv-reading-band') && mv.includes('className="metrics-spacer"'),
  'MV must keep its independent numeric column rather than use the Anaesth/ITU row layout')
assert(!temperature.includes('useEdumonMonitorRowSync') && [3, 4, 5].every(n => rows.includes('repeat(' + n + ', minmax(0, 1fr))')),
  'EDUMON must keep its three-slot minimum, grow with optional traces and not use a height observer')
assert(!mobile.includes('grid-auto-rows: 0') && !mobile.includes('grid-template-rows: repeat(5'),
  'tablet layout must not collapse extra readings or reserve unused slots')
assert(!desktopLayout.includes('width: 100vw;'), 'the EDUMON display must fit inside the padded mobile shell')

assert(app.includes('function EdumonMonitor({ module, link }'), 'Ana and ICU must continue to render through one shared EdumonMonitor composition')
assert(app.includes('return <EdumonMonitor module={EDUMON_MODULES[moduleId]} link={link} />'), 'module routing must select configuration, not a separate product monitor implementation')
assert(app.includes("moduleId === 'ana' && params.has('simulation')") && app.includes('if (simulation && !link)'), 'only Anaesth can open a V3 room and an invalid link must not fall through to Standalone')
assert(profile.includes("waveforms: ['ecg', 'arterial-pressure', 'pleth', 'capnography']"), 'common profile must own the common waveform family including capnography')
assert(profile.includes("measurements: ['heart-rate', 'arterial-pressure', 'spo2', 'nibp', 'etco2', 'temperature']"), 'common profile must own shared monitor measurements including temperature')
assert(profile.includes('respiratoryPhysiology: true'), 'common profile must declare shared respiratory physiology')
assert(modules.includes('monitorProfile: EDUMON_PRODUCT_MONITOR_PROFILES.ana'), 'EDUMON-Ana must bind to the shared monitor profile')
assert(modules.includes('monitorProfile: EDUMON_PRODUCT_MONITOR_PROFILES.icu'), 'EDUMON-ICU must bind to the shared monitor profile')
assert(monitorEngine.includes('export function generateMonitorSamples'), 'common EDUMON waveform engine must remain product-neutral')
assert(respiratoryRuntime.includes("../core/physiology/respiratory"), 'common EDUMON respiratory runtime must continue to consume EDUSIM respiratory physiology')
assert(respiratoryRuntime.includes('currentEdumonRespiratorySpO2'), 'pulse oximetry must be able to consume the shared respiratory output')
assert(respiratoryRuntime.includes('maxSpO2: Math.min(respiratory.maxSpO2, state.spo2)'), 'configured SpO2 must act as a ceiling rather than bypass gas exchange')
assert(monitorEngine.includes('currentEdumonRespiratorySpO2(state.spo2)'), 'displayed pulse oximetry must use shared gas-exchange saturation')
const capnoMounts = workspace.match(/<EdumonCapnographySurface\b[^>]*\/>/g) ?? []
assert(capnoMounts.length === 1 && ['patientState', 'v2RespiratoryState', 'simulation', 'localRecoveryTime']
  .every(prop => capnoMounts[0].includes(`${prop}={${prop}}`)), 'shared EDUMON workspace must mount capnography once for both products and inject optional authoritative v2 readings')
assert(capnography.includes('stepEdumonRespiratoryRuntime'), 'capnography must consume the shared EDUMON respiratory runtime')
assert(capnography.includes('estimatedEtCo2MmHg'), 'capnography must derive EtCO2 from shared respiratory physiology')
assert(capnography.includes('breathPhase'), 'capnography must integrate breath phase continuously instead of deriving phase directly from time and RR')
assert(capnography.includes('waveformIsFrozen()'), 'capnography must honour the common waveform freeze control')
assert(capnography.includes('EtCO₂'), 'capnography must expose a common EtCO2 numeric measurement')
assert(workspace.includes('<EdumonTemperatureSurface patientState={patientState} />'), 'shared EDUMON workspace must mount temperature once for both products')
assert(temperature.includes(".simulation-console-footer .edumon-control-strip"), 'temperature must render in the bottom monitor strip rather than the primary measurement rail')
assert(temperature.includes('edumon-temperature-container'), 'temperature must expose a compact footer monitor tile')
assert(temperature.includes('temperatureC'), 'temperature surface must consume the shared patient temperature state')
assert(!temperature.includes('.edumon-monitor-body .edumon-measurements'), 'temperature must not render in the right-hand vital-sign measurement rail')
assert(!fs.existsSync('src/edumon/ana/monitorEngine.ts'), 'EDUMON-Ana must not grow a duplicate monitor engine')
assert(!fs.existsSync('src/edumon/icu/monitorEngine.ts'), 'EDUMON-ICU must not grow a duplicate monitor engine')
assert(!fs.existsSync('src/edumon/ana/capnographyEngine.ts'), 'EDUMON-Ana must not grow a duplicate capnography engine')
assert(!fs.existsSync('src/edumon/icu/capnographyEngine.ts'), 'EDUMON-ICU must not grow a duplicate capnography engine')

if (!process.exitCode) console.log('EDUMON Ana/ICU common monitor architecture regression checks passed')

// The monitor strip must remain visible with or without authenticated instructor tools.
assert(app.includes('<EdumonMonitorVentilatorStrip patientState={link ? patientState : effectivePatientState} onPatientStateChange={setPatientState}'), 'linked ventilator edits must preserve patient targets; unlinked monitors must retain the effective patient state')
assert(app.includes('v2RespiratoryState={v2PreviewEnabled ? v2RespiratoryState : undefined}'), 'monitor footer must retain optional canonical v2 respiratory values')
assert(app.includes("if (view !== 'monitor') return null"), 'instructor view must not mount a second monitor ventilator controller')
assert(workspace.includes("view === 'instructor'") && workspace.includes('<EdumonVentilatorControl'), 'instructor view must mount the same ventilator controls explicitly')
assert(app.includes('devicePatientState={link ? patientState : undefined}') && workspace.includes('devicePatientState = patientState,') &&
  workspace.includes('<EdumonVentilatorControl linkedSimulation={Boolean(simulation)} patientState={devicePatientState}'), 'instructor ventilator edits must preserve linked targets and fall back to the workspace patient when unlinked')
assert(workspaceShell.includes('SimulationWorkspaceViewContext.Provider value={effectiveView}'), 'workspace must supply the actual rendered view to descendants')
assert(!ventilator.includes('MutationObserver') && !ventilator.includes('createPortal'), 'ventilator strip must not rely on fragile DOM portal discovery')

assert(desktopLayout.includes('@media (min-width: 1181px)'), 'Anaesth desktop layout must account for authenticated instructor view switcher')
assert(desktopLayout.includes('.edumon-app-shell > .edumon-workspace') && desktopLayout.includes('flex: 1 1 0;') && desktopLayout.includes('height: auto;'), 'Anaesth desktop workspace must consume remaining viewport height instead of being clipped by extra switcher')
assert(desktopLayout.includes('.edumon-app-shell > .simulation-view-switcher'), 'desktop view switcher must be included in flex height budgeting')

// Temporarily keep Anaesth in Monitor view while the desktop view-selector placement is reviewed.
assert(app.includes("instructorVisible={module.id !== 'ana'}"), 'Anaesth must temporarily hide Monitor/Instructor view switcher')
