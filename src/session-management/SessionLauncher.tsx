import { EDUSIM_ROUTES } from '../edusimRoutes'
import { InstructorLobby, CandidateLobby } from './SimulationLobby'
import { candidatePath } from './simulationRoom'
import { useState, type FormEvent } from 'react'
import { InstructorAccountDialog, useInstructorAccountAuth } from '../components/InstructorAccountAuth'
import { supportsRuntimeMode } from '../core/runtimeModes'
import { EDUVENT_SCENARIO_CODEC } from '../eduvent/scenarioCodec'
import type { EdumonStoredScenario } from '../edumon/scenarioTypes'
import type { InstructorScenarioSnapshot } from '../instructorAccount'
import { routeToSelfDirectedAssignment } from '../selfDirectedAssignments'
import { SCENARIO_PRODUCTS } from '../teaching/scenario/products'
import { useProductScenarioLibrary } from '../teaching/scenario/useProductScenarioLibrary'
import {
  addParticipant, canPrepare, displays, modes, selectDisplay,
  type Display, type LiveMode, type Preparation, type Product, type SessionMode,
} from './modes'
import './SessionLauncher.css'

function RemoteAccess() {
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const open = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await routeToSelfDirectedAssignment(code)
    } catch {
      setError('Unable to open the assignment. Check the code, its availability and your connection.')
      setBusy(false)
    }
  }
  return <form onSubmit={open}>
    <label htmlFor="assignment-code">Assignment code</label>
    <div className="launch-actions">
      <input id="assignment-code" value={code} autoComplete="off" autoCapitalize="characters"
        placeholder="8 characters" disabled={busy} required
        onChange={event => setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8))} />
      <button disabled={busy || code.length !== 8}>{busy ? 'Opening…' : 'Open assignment'}</button>
    </div>
    {error && <p role="alert">{error}</p>}
    <p>Your MCQ score is shown during this run. There is no assessment timer.</p>
  </form>
}

function SimulationSetup({ product }: { product: Product }) {
  const [plan, setPlan] = useState<Preparation>(() => {
    const initial: Preparation = { mode: 'simulation', product, participants: [] }
    const hosted = addParticipant(initial, { id: 'host', role: 'instructor' })
    return addParticipant(hosted, { id: 'learner', role: 'candidate' })
  })
  const screens = plan.participants.filter(p => p.role === 'display')
  return <>
    <p>Display planning only. These choices do not connect devices.</p>
    {screens.map((screen, index) => <div key={screen.id} className="launch-actions">
      <label htmlFor={screen.id}>Display {index + 1}</label>
      <select id={screen.id} value={screen.view} onChange={event => {
        const view = event.target.value as Display
        setPlan(current => selectDisplay(current, screen.id, view))
      }}>
        {displays[product].map(view => <option key={view}>{view}</option>)}
      </select>
      <button type="button" aria-label={`Remove display ${index + 1}`}
        onClick={() => setPlan(current => ({ ...current, participants: current.participants.filter(p => p.id !== screen.id) }))}>Remove</button>
    </div>)}
    <button type="button" onClick={() => {
      const id = 'display-' + crypto.randomUUID()
      setPlan(current => addParticipant(current, { id, role: 'display', view: displays[product][0] }))
    }}>Add display</button>
  </>
}

function ClassroomSetup({ product }: { product: Product }) {
  const mv = useProductScenarioLibrary<InstructorScenarioSnapshot>('mv', product === 'mv', EDUVENT_SCENARIO_CODEC)
  const monitor = useProductScenarioLibrary<EdumonStoredScenario>('anaesth', product === 'anaesth')
  const library = product === 'mv' ? mv : monitor
  const [selected, setSelected] = useState('')
  const supported = (scenario: InstructorScenarioSnapshot | EdumonStoredScenario) =>
    (scenario as { supportedModes?: readonly unknown[] }).supportedModes
  const cases = library.items.filter(item => supportsRuntimeMode(supported(item.scenario), modes.classroom.runtime))
  const scenario = cases.find(item => item.id === selected)
  const url = new URLSearchParams({ scenario: selected, mode: 'standalone' })
  return <>
    <label htmlFor="classroom-case">Classroom scenario</label>
    <select id="classroom-case" value={selected} onChange={event => setSelected(event.target.value)}>
      <option value="">Select a saved scenario</option>
      {cases.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
    {library.message && <p role="alert">{library.message}</p>}
    {scenario && supportsRuntimeMode(supported(scenario.scenario), 'standalone') &&
      <a href={SCENARIO_PRODUCTS[product].route + '?' + url}>Rehearse on this device</a>}
    <p>Classroom progress will show each participant’s name and current stage only.</p>
  </>
}

function LiveSetup({ mode }: { mode: LiveMode }) {
  const [product, setProduct] = useState<Product>('anaesth')
  return <>
    {mode === 'classroom' && <p role="status">Preparation only. This page does not connect devices or track participants yet.</p>}
    <label htmlFor="setup-product">Simulator</label>
    <select id="setup-product" value={product} onChange={event => setProduct(event.target.value as Product)}>
      <option value="anaesth">Anaesth</option>
      <option value="mv">Mechanical ventilation</option>
    </select>
    {mode === 'simulation' && product === 'anaesth' && <InstructorLobby />}
    {mode === 'simulation' && product === 'mv' && <p>Online joining is available for Anaesth only. MV uses the existing simulator session controls.</p>}
    {mode === 'simulation' ? <details className="display-plan">
      <summary>Plan read-only displays</summary>
      <SimulationSetup key={product} product={product} />
    </details> : <ClassroomSetup key={product} product={product} />}
    <a href={SCENARIO_PRODUCTS[product].route}>Open simulator without this room</a>
  </>
}

export function SessionLauncher({ mode }: { mode: SessionMode }) {
  if (mode === 'simulation' && new URLSearchParams(location.search).get('join') === '1') return <CandidateLobby />
  return <AccountLauncher mode={mode} />
}

function AccountLauncher({ mode }: { mode: SessionMode }) {
  const auth = useInstructorAccountAuth()
  const instructor = Boolean(auth.account)
  return <section className="session-launcher" aria-label="Session modes">
    <nav aria-label="Choose a mode">
      {(Object.keys(modes) as SessionMode[]).map(id => <a key={id}
        href={id === 'standalone' ? '/' : '/?sessionMode=' + id}
        aria-current={mode === id ? 'page' : undefined}>{modes[id].label}</a>)}
    </nav>
    <div className="launch-actions">
      <p>{mode === 'simulation' ? 'Start an online Anaesth session and invite one candidate.' : modes[mode].detail}</p>
      {mode === 'simulation' && <a className="launch-settings" href={candidatePath}>Join with code</a>}
      {(mode === 'standalone' || instructor) && <a className="launch-settings" href={EDUSIM_ROUTES.settings}>Configuration</a>}
      <button type="button" onClick={() => { auth.setAuthMode('signin'); auth.setOpen(true) }}>
        {instructor ? 'Instructor account' : 'Instructor sign in'}
      </button>
    </div>
    {!canPrepare(mode, instructor) && <p>{mode === 'simulation' ? 'Instructors sign in to start. Candidates can enter a code, scan the QR code or open the invitation link.' : 'Sign in to prepare a classroom.'}</p>}
    {mode === 'remote' && <RemoteAccess />}
    {mode !== 'standalone' && mode !== 'remote' && instructor &&
      <LiveSetup key={auth.account?.id} mode={mode} />}
    {mode !== 'standalone' && instructor && <a href="/scenarios">
      {mode === 'remote' ? 'Publish an assignment in Scenario Studio' : 'Open Scenario Studio'}
    </a>}
    <InstructorAccountDialog auth={auth} />
  </section>
}
