import { useEffect, useMemo, useState } from 'react'
import { listInstructorPresets, type InstructorPresetRow } from '../instructorAccount'
import { InstructorAccountDialog, InstructorAccountForm, useInstructorAccountAuth } from '../components/InstructorAccountAuth'
import { SimulationAboutDialog } from '../components/SimulationAboutDialog'
import {
  LOPPJUSIM_RUNTIME_MODE_CONTRACTS,
  normalizeSupportedRuntimeModes,
  type LoppjuSimRuntimeMode,
} from '../core/runtimeModes'
import { createDefaultVentilatorScenario } from './modules/ventilator/defaultScenario'
import { VentilatorScenarioEditor } from './modules/ventilator/VentilatorScenarioEditor'
import { EdumonScenarioEditor } from './modules/edumon/EdumonScenarioEditor'
import { ProfileEditor } from './ProfileEditor'
import { OrganisationManager } from './OrganisationManager'
import { StudioUiEnhancements } from './StudioUiEnhancements'
import type { EdumonStoredScenario } from '../edumon/scenarioTypes'
import type { ProductScenarioRow } from '../teaching/scenario/productLibrary'
import { SCENARIO_PRODUCTS, type ScenarioProductId } from '../teaching/scenario/products'
import { DEFAULT_SCENARIO_MODULE_ID, SCENARIO_MODULES } from './modules/registry'
import { SCENARIO_BUILDER_VERSION } from './version'
import './scenarioBuilder.css'
import './clinicalSections.css'
import './scenarioStudioLight.css'
import './scenarioStudioCleanup.css'
import './scenarioLaunch.css'

type StudioResource = 'scenarios' | 'profiles' | 'organisation'

type PendingScenarioLaunch = {
  product: ScenarioProductId
  id: string
  name: string
  modes: LoppjuSimRuntimeMode[]
}

function moduleIdFromProduct(product: string | null) {
  if (product === 'anaesth') return 'anaesth'
  if (product === 'icu') return 'icu'
  if (product === 'mv') return 'ventilator'
  return DEFAULT_SCENARIO_MODULE_ID
}

function productFromModuleId(moduleId: string): ScenarioProductId {
  if (moduleId === 'anaesth') return 'anaesth'
  if (moduleId === 'icu') return 'icu'
  return 'mv'
}

function supportedModesForScenario(scenario: unknown) {
  if (!scenario || typeof scenario !== 'object') return normalizeSupportedRuntimeModes()
  const modes = (scenario as { supportedModes?: readonly unknown[] }).supportedModes
  return normalizeSupportedRuntimeModes(modes)
}

export function ScenarioBuilderApp() {
  const auth = useInstructorAccountAuth()
  const { account } = auth
  const accountId = account?.id
  const [presets, setPresets] = useState<InstructorPresetRow[]>([])
  const [moduleId, setModuleId] = useState(() => moduleIdFromProduct(new URLSearchParams(window.location.search).get('product')))
  const [resource, setResource] = useState<StudioResource>('scenarios')
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [pendingLaunch, setPendingLaunch] = useState<PendingScenarioLaunch | null>(null)
  const defaultScenario = useMemo(() => createDefaultVentilatorScenario(), [])
  const requestedScenarioId = useMemo(() => new URLSearchParams(window.location.search).get('scenario'), [])

  useEffect(() => {
    let active = true
    setPresets([])
    setMessage(null)
    setPendingLaunch(null)
    setLoading(Boolean(accountId))
    if (accountId) {
      void listInstructorPresets()
        .then(rows => { if (active) setPresets(rows) })
        .catch(() => { if (active) setMessage('Unable to load scenarios. Check your connection and try again.') })
        .finally(() => { if (active) setLoading(false) })
    }
    return () => { active = false }
  }, [accountId])

  const refreshPresets = async () => {
    const next = await listInstructorPresets()
    setPresets(next.filter(row => row.instructor_id === accountId))
  }

  const dynamicPresets = useMemo(() => {
    const items = presets.filter((preset) => preset.scenario.kind === 'dynamic')
    if (!requestedScenarioId) return items
    return [...items].sort((a, b) => Number(b.id === requestedScenarioId) - Number(a.id === requestedScenarioId))
  }, [presets, requestedScenarioId])
  const staticPresets = useMemo(() => presets.filter((preset) => (preset.scenario.kind ?? 'static') === 'static'), [presets])
  const selectedModule = SCENARIO_MODULES.find((module) => module.id === moduleId) ?? SCENARIO_MODULES[0]

  const startProductScenario = (product: ScenarioProductId, id: string, mode: LoppjuSimRuntimeMode) => {
    const url = new URL(SCENARIO_PRODUCTS[product].route, window.location.origin)
    url.searchParams.set('scenario', id)
    url.searchParams.set('mode', mode)
    window.open(url.toString(), '_blank', 'noopener,noreferrer')
  }

  const requestProductScenarioLaunch = (product: ScenarioProductId, id: string, name: string, scenario: unknown) => {
    const modes = supportedModesForScenario(scenario)
    if (modes.length === 1) {
      startProductScenario(product, id, modes[0])
      return
    }
    setPendingLaunch({ product, id, name, modes })
  }

  const startScenario = (preset: InstructorPresetRow) => requestProductScenarioLaunch(preset.product ?? 'mv', preset.id, preset.name, preset.scenario)
  const startEdumonScenario = (row: ProductScenarioRow<EdumonStoredScenario>) => requestProductScenarioLaunch(row.product, row.id, row.name, row.scenario)

  const selectModule = (nextModuleId: string) => {
    setModuleId(nextModuleId)
    const url = new URL(window.location.href)
    url.searchParams.set('product', productFromModuleId(nextModuleId))
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  }

  const closeBuilder = () => {
    window.location.assign('/')
  }

  return (
    <main className="scenario-builder-app">
      <StudioUiEnhancements />
      <InstructorAccountDialog auth={auth} />
      {pendingLaunch && <div className="scenario-builder-launch-menu" role="dialog" aria-modal="false" aria-label="Choose simulator mode">
        <div className="scenario-builder-launch-menu-heading">
          <div><span>Open in simulator</span><strong>{pendingLaunch.name}</strong></div>
          <button type="button" onClick={() => setPendingLaunch(null)} aria-label="Close mode chooser">×</button>
        </div>
        <small>Choose how this scenario should run.</small>
        <div className="scenario-builder-launch-mode-list">
          {pendingLaunch.modes.map((mode) => {
            const contract = LOPPJUSIM_RUNTIME_MODE_CONTRACTS[mode]
            return <button key={mode} type="button" onClick={() => {
              const launch = pendingLaunch
              setPendingLaunch(null)
              startProductScenario(launch.product, launch.id, mode)
            }}>
              <strong>{contract.label}</strong>
              <span>{contract.description}</span>
            </button>
          })}
        </div>
      </div>}
      <SimulationAboutDialog
        open={aboutOpen}
        productLabel="LoppjuSIM-Studio"
        title="Simulation Studio"
        description="The shared LoppjuSIM authoring workspace for scenarios, organisation patient libraries and simulation actions."
        version={SCENARIO_BUILDER_VERSION}
        onClose={() => setAboutOpen(false)}
        legalContext="authoring"
      />
      <header className="scenario-builder-appbar">
        <div>
          <h1>LoppjuSIM-Studio</h1>
          <small>Studio v{SCENARIO_BUILDER_VERSION} · LoppjuSIM shared authoring framework</small>
        </div>
        <div className="scenario-builder-appbar-actions">
          {!account && <button type="button" onClick={() => { auth.setAuthMode('signin'); auth.setOpen(true) }}>Instructor sign in</button>}
          {account && <span className="scenario-builder-account">{account.email}</span>}
          {account && <button type="button" onClick={() => void auth.logout()} disabled={auth.busy}>Sign out</button>}
          <button type="button" onClick={() => setAboutOpen(true)}>About</button>
          <button type="button" className="scenario-builder-primary" onClick={closeBuilder}>Return to LoppjuSIM</button>
        </div>
      </header>

      {resource !== 'organisation' && <section className="scenario-builder-modulebar">
        <label>
          <span>Simulation module</span>
          <select value={moduleId} onChange={(event) => selectModule(event.target.value)}>
            {SCENARIO_MODULES.map((module) => <option key={module.id} value={module.id} disabled={!module.available}>{module.label}</option>)}
          </select>
        </label>
        <div>
          <strong>{selectedModule.label}</strong>
          <p>{selectedModule.description}</p>
        </div>
      </section>}

      <nav className="scenario-builder-resourcebar" aria-label="Studio resources">
        <button type="button" className={resource === 'scenarios' ? 'selected' : ''} onClick={() => setResource('scenarios')}>Scenarios</button>
        <button type="button" className={resource === 'profiles' ? 'selected' : ''} onClick={() => setResource('profiles')}>Patient</button>
        <button type="button" className={resource === 'organisation' ? 'selected' : ''} onClick={() => setResource('organisation')}>Organisation</button>
        <button type="button" onClick={() => window.location.assign('/actions')}>Actions</button>
      </nav>

      {account && (message || auth.error) && <div role="alert" className="scenario-builder-message">{message || auth.error}</div>}
      {auth.checking || (account && loading) ? (
        <section className="scenario-builder-state">Loading Studio workspace…</section>
      ) : !account ? (
        <section className="scenario-builder-signin">
          <div>
            <span>Instructor cloud</span>
            <h2>{auth.authMode === 'reset' ? 'Reset instructor password' : 'Sign in to LoppjuSIM-Studio'}</h2>
            <p>Organisation membership and shared libraries use your permanent instructor account.</p>
          </div>
          <InstructorAccountForm auth={auth} />
          {auth.message && <div className="scenario-builder-message" role="status">{auth.message}</div>}
          {auth.error && <div className="scenario-builder-message" role="alert">{auth.error}</div>}
        </section>
      ) : resource === 'organisation' ? (
        <section className="scenario-builder-workspace"><OrganisationManager /></section>
      ) : resource === 'profiles' ? (
        <section className="scenario-builder-workspace">
          <ProfileEditor product={moduleId === 'ventilator' ? 'mv' : moduleId === 'anaesth' ? 'anaesth' : 'icu'} />
        </section>
      ) : moduleId === 'ventilator' ? (
        <section className="scenario-builder-workspace">
          <VentilatorScenarioEditor
            seedScenario={defaultScenario}
            dynamicPresets={dynamicPresets}
            staticPresets={staticPresets}
            onRefresh={refreshPresets}
            onStartScenario={startScenario}
            onClose={closeBuilder}
          />
        </section>
      ) : moduleId === 'anaesth' || moduleId === 'icu' ? (
        <section className="scenario-builder-workspace">
          <EdumonScenarioEditor product={moduleId} onStartScenario={startEdumonScenario} />
        </section>
      ) : (
        <section className="scenario-builder-state">
          <span>{selectedModule.shortLabel}</span>
          <h2>{selectedModule.label}</h2>
          <p>{selectedModule.description}</p>
        </section>
      )}
    </main>
  )
}
