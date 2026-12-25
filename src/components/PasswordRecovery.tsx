import { useState, useSyncExternalStore, type FormEvent } from 'react'
import { instructorAuthError } from '../teaching/account/InstructorAccountService'
import type { watchPasswordRecovery } from '../teaching/account/InstructorPasswordRecovery'
import '../account.css'

export function PasswordRecovery({ recovery }: { recovery: ReturnType<typeof watchPasswordRecovery> }) {
  const status = useSyncExternalStore(recovery.subscribe, recovery.snapshot)
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [done, setDone] = useState<{ signedOut: boolean } | null>(null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || status !== 'ready' || password !== confirmation || password.length < 8) return
    setBusy(true)
    setMessage('')
    try {
      setDone(await recovery.update(password, confirmation))
      setPassword('')
      setConfirmation('')
    } catch (cause) {
      setMessage(instructorAuthError(cause, 'Unable to update the password. Try a different password or request another link.'))
    } finally {
      setBusy(false)
    }
  }
  return <main className="edusim-landing-page"><section className="edusim-landing-shell">
    <h1>Reset instructor password</h1>
    {done ? <p role="status">Password updated. {done.signedOut ? 'Sign in with your new password.' : 'Automatic sign-out failed. Sign out from Instructor account before signing in again.'}</p>
      : status === 'waiting' ? <p role="status">Checking your reset link…</p>
      : status === 'invalid' ? <p role="alert">This link is invalid, expired or already used. Return to Instructor sign in and request a new link.</p>
      : <form className="account-auth-form" onSubmit={submit}>
        <label>New password (at least 8 characters)<input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={event => setPassword(event.target.value)} /></label>
        <label>Confirm password<input type="password" autoComplete="new-password" minLength={8} required value={confirmation} onChange={event => setConfirmation(event.target.value)} /></label>
        {confirmation && password !== confirmation && <p role="alert">The passwords do not match.</p>}
        <button type="submit" className="account-primary-button" disabled={busy || password !== confirmation || password.length < 8}>{busy ? 'Updating…' : 'Update password'}</button>
        {message && <p role="alert">{message}</p>}
      </form>}
    <a href="/">Return to LoppjuSIM</a>
  </section></main>
}
