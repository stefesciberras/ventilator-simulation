import './session-v2/cloudEntry'
import { StrictMode, useEffect, useState, type FormEvent } from 'react'
import { supabase } from './session/supabase'
import { isPermanentInstructor } from './teaching/account/InstructorAccountService'
import { createRoot } from 'react-dom/client'
import { EdusimLanding } from './EdusimLanding'
import { EduventApp } from './eduvent/EduventApp'
import { ScenarioBuilderApp } from './scenario-builder/ScenarioBuilderApp'
import { ActionEditorApp } from './action-editor/ActionEditorApp'
import { installActionEditorEffectsHelpRuntime } from './action-editor/actionEditorEffectsHelpRuntime'
import { EdumonApp } from './edumon/EdumonApp'
import { installTabletResponsiveMode } from './tabletResponsiveRuntime'
import { installSelfDirectedScenarioPanelDrag } from './selfDirectedScenarioPanel'
import { installCollapsibleHeaderRuntime } from './components/collapsibleHeaderRuntime'
import { installActionLevelIndicatorRuntime } from './edumon/actionLevelIndicatorRuntime'
import { installEdumonDoaInteractionRuntime, installSimulatorBackNavigationGuard } from './simulationInteractionRuntime'
import { installCandidateInvitationRuntime } from './teaching/session/candidateInvitationRuntime'
import { SharedAlarmMetricHighlight } from './components/SharedAlarmMetricHighlight'
import { EDUMON_ALARM_METRIC_HIGHLIGHTS } from './edumon/alarmMetricHighlights'
import './styles.css'
import './alarm.css'
import './mobile-metrics.css'
import './teaching/TeachingMediaPresentation.css'
import './teaching/TeachingSharedWaveform.css'
import './tablet-responsive.css'
import './tablet-runtime.css'
import './selfDirectedScenarioPanel.css'
import './edumon/mobile-display-fixes.css'
import './edumon/action-level-indicator.css'
import './edumon/footer-alignment.css'
import './edumon/patient-control-cleanup.css'
import './action-editor/actionEditorEnhancements.css'
import './components/SharedAlarmMetricHighlight.css'
import './components/collapsibleHeaderRuntime.css'
import './scenario-builder/scenarioNavigation.css'
import './simulationInteractionRuntime.css'

const pathname = window.location.pathname
const isLandingRoute = pathname === '/'
const isEduventRoute = pathname === '/eduvent' || pathname.startsWith('/eduvent/')
const isEdumonRoute = pathname === '/edumon' || pathname.startsWith('/edumon/')
const isScenarioBuilderRoute = pathname === '/scenarios' || pathname.startsWith('/scenarios/')
const isActionEditorRoute = pathname === '/actions' || pathname.startsWith('/actions/')

if (isEduventRoute || isEdumonRoute) {
  installSimulatorBackNavigationGuard()
  installTabletResponsiveMode()
  installCollapsibleHeaderRuntime()
  if (!(isEdumonRoute && pathname === '/edumon/ana' && new URLSearchParams(location.search).get('sessionV2Preview') === '1')) {
    installCandidateInvitationRuntime()
  }
  if (isEdumonRoute) {
    installActionLevelIndicatorRuntime()
    installEdumonDoaInteractionRuntime()
  }
  if (isEduventRoute) installSelfDirectedScenarioPanelDrag()
}

if (isActionEditorRoute) installActionEditorEffectsHelpRuntime()

// Subscribe before React mounts so recovery events cannot be lost during rendering.
let recoveryUserId: string | null = null
const recoveryListeners = new Set<() => void>()
const recoveryRoute = new URLSearchParams(location.search).get('passwordRecovery') === '1' ||
  new URLSearchParams(location.hash.slice(1)).get('type') === 'recovery'
if (recoveryRoute) {
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY' && isPermanentInstructor(session?.user)) {
      recoveryUserId = session!.user.id
    } else if (event === 'SIGNED_OUT' || (session && session.user.id !== recoveryUserId)) {
      recoveryUserId = null
    }
    recoveryListeners.forEach(listener => listener())
  })
}

function PasswordRecovery() {
  const [ready, setReady] = useState(Boolean(recoveryUserId))
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [done, setDone] = useState(false)
  useEffect(() => {
    const listener = () => setReady(Boolean(recoveryUserId))
    recoveryListeners.add(listener)
    listener()
    return () => { recoveryListeners.delete(listener) }
  }, [])
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!recoveryUserId || busy || password !== confirmation || password.length < 8) return
    setBusy(true)
    setMessage('')
    try {
      const { data, error } = await supabase.auth.getUser()
      if (error || !recoveryUserId || data.user?.id !== recoveryUserId) throw new Error('Recovery session is no longer valid. Request a new link.')
      const result = await supabase.auth.updateUser({ password })
      if (result.error) throw result.error
      recoveryUserId = null
      setPassword('')
      setConfirmation('')
      setDone(true)
      await supabase.auth.signOut()
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Password update failed.')
    } finally { setBusy(false) }
  }
  return <main className="edusim-landing-page"><section className="edusim-landing-shell">
    <h1>Reset instructor password</h1>
    {done ? <p>Password updated. <a href="/">Return to sign in</a>.</p> : ready ?
      <form className="account-auth-form" onSubmit={submit}>
        <label>New password<input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={event => setPassword(event.target.value)} /></label>
        <label>Confirm password<input type="password" autoComplete="new-password" minLength={8} required value={confirmation} onChange={event => setConfirmation(event.target.value)} /></label>
        <button disabled={busy || password !== confirmation || password.length < 8}>Update password</button>
      </form> : <p>Waiting for a valid recovery session. If the link has expired or was already used, return home and request another.</p>}
    {message && <p role="alert">{message}</p>}
    <a href="/">Return to LoppjuSIM</a>
  </section></main>
}

function RoutedApp() {
  if (recoveryRoute) return <PasswordRecovery />
  if (isActionEditorRoute) return <ActionEditorApp />
  if (isScenarioBuilderRoute) return <ScenarioBuilderApp />
  if (isEdumonRoute) return <EdumonApp />
  if (isEduventRoute) return <EduventApp />
  if (isLandingRoute) return <EdusimLanding />
  return <EdusimLanding />
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SharedAlarmMetricHighlight rules={isEdumonRoute ? EDUMON_ALARM_METRIC_HIGHLIGHTS : []} />
    <RoutedApp />
  </StrictMode>,
)
