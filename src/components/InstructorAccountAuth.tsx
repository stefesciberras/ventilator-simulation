import { useEffect, useState, type FormEvent } from 'react'
import type { User } from '@supabase/supabase-js'
import {
  createInstructorAccount,
  instructorAuthError,
  requestInstructorPasswordReset,
  getInstructorAccount,
  signInInstructor,
  signOutInstructor,
  subscribeToInstructorAccount,
} from '../teaching/account/InstructorAccountService'
import '../account.css'

export interface InstructorAccountAuthState {
  account: User | null
  open: boolean
  authMode: 'signin' | 'signup' | 'reset'
  email: string
  password: string
  busy: boolean
  message: string | null
  error: string | null
  setOpen: (open: boolean) => void
  setAuthMode: (mode: 'signin' | 'signup' | 'reset') => void
  setEmail: (email: string) => void
  setPassword: (password: string) => void
  setMessage: (message: string | null) => void
  setError: (error: string | null) => void
  submitAuth: (event: FormEvent) => Promise<void>
  logout: () => Promise<void>
  checking: boolean
}

export function useInstructorAccountAuth({
  locked = false,
  onAccountChange,
}: {
  locked?: boolean
  onAccountChange?: (account: User | null) => void
} = {}): InstructorAccountAuthState {
  const [account, setAccount] = useState<User | null>(null)
  const [open, setOpenState] = useState(false)
  const [authMode, setAuthModeState] = useState<'signin' | 'signup' | 'reset'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [checking, setChecking] = useState(true)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    let changed = false
    const unsubscribe = subscribeToInstructorAccount((user) => {
      if (!active) return
      changed = true
      setAccount(user)
      setChecking(false)
      setMessage(null)
      setError(null)
    }, true)
    void getInstructorAccount().then((user) => {
      if (active && !changed) setAccount(user)
    }).catch((cause) => {
      if (active && !changed) setError(instructorAuthError(cause, 'Unable to restore the instructor account. Please sign in again.'))
    }).finally(() => {
      if (active) setChecking(false)
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    onAccountChange?.(account)
  }, [account, onAccountChange])

  const setOpen = (next: boolean) => {
    setOpenState(next)
    if (!next) {
      setPassword('')
      setAuthModeState('signin')
    }
  }

  const setAuthMode = (mode: 'signin' | 'signup' | 'reset') => {
    setAuthModeState(mode)
    setPassword('')
    setMessage(null)
    setError(null)
  }

  const submitAuth = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (locked) {
      setError('End or leave the teaching session before changing instructor account.')
      return
    }
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      if (authMode === 'reset') {
        await requestInstructorPasswordReset(email)
        setMessage('If the account exists, a reset link will be sent. Check your inbox and spam folder.')
      } else if (authMode === 'signin') {
        const user = await signInInstructor(email, password)
        setAccount(user)
        setMessage('Instructor account connected.')
        setPassword('')
      } else {
        const created = await createInstructorAccount(email, password)
        setPassword('')
        if (created.confirmationRequired) {
          setMessage('Account created. Check your email to confirm the address, then return to LoppjuSIM and sign in.')
        } else if (created.user) {
          setAccount(created.user)
          setMessage('Instructor account created and connected.')
        }
      }
    } catch (cause) {
      setError(instructorAuthError(cause, authMode === 'reset'
        ? 'Unable to request a reset link. Check the email address and try again.'
        : 'Unable to complete the account request. Please try again.'))
    } finally {
      setBusy(false)
    }
  }

  const logout = async () => {
    if (locked) {
      setError('End or leave the teaching session before signing out.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await signOutInstructor()
      setAccount(null)
      setMessage('Instructor cloud account disconnected.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to sign out.')
    } finally {
      setBusy(false)
    }
  }

  return {
    account,
    open,
    authMode,
    email,
    password,
    busy,
    message,
    error,
    setOpen,
    setAuthMode,
    setEmail,
    setPassword,
    setMessage,
    setError,
    submitAuth,
    logout,
    checking,
  }
}

export function InstructorCloudIcon({ connected }: { connected: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7.2 18.2h10.1a4 4 0 0 0 .7-7.9A6.2 6.2 0 0 0 6.2 8.6a4.9 4.9 0 0 0 1 9.6Z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      {connected && <path d="m9.2 13.2 1.8 1.8 3.9-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  )
}

export function InstructorAccountButton({ auth }: { auth: InstructorAccountAuthState }) {
  const label = auth.account?.email ?? 'Instructor cloud account'
  return (
    <button
      type="button"
      className={`top-account-button ${auth.account ? 'connected' : ''}`}
      title={label}
      aria-label={auth.account ? `Instructor cloud account connected as ${auth.account.email}` : 'Instructor cloud account sign in'}
      onClick={() => { auth.setOpen(true); auth.setMessage(null); auth.setError(null) }}
    >
      <InstructorCloudIcon connected={Boolean(auth.account)} />
    </button>
  )
}

export function InstructorAccountForm({ auth, locked = false, allowSignup = false }: {
  auth: InstructorAccountAuthState
  locked?: boolean
  allowSignup?: boolean
}) {
  const reset = auth.authMode === 'reset'
  const signup = auth.authMode === 'signup'
  const disabled = auth.busy || locked
  return <>
    {allowSignup && !reset && <div className="account-auth-tabs">
      <button type="button" disabled={disabled} className={!signup ? 'selected' : ''} onClick={() => auth.setAuthMode('signin')}>Sign in</button>
      <button type="button" disabled={disabled} className={signup ? 'selected' : ''} onClick={() => auth.setAuthMode('signup')}>Create account</button>
    </div>}
    <form className="account-auth-form" onSubmit={(event) => void auth.submitAuth(event)}>
      <label><span>Email</span><input type="email" value={auth.email} onChange={(event) => auth.setEmail(event.target.value)} autoComplete="email" required /></label>
      {!reset && <label><span>Password</span><input type="password" value={auth.password} onChange={(event) => auth.setPassword(event.target.value)} autoComplete={signup ? 'new-password' : 'current-password'} minLength={signup ? 8 : undefined} required /></label>}
      <button type="submit" className="account-primary-button" disabled={disabled}>
        {auth.busy ? 'Please wait…' : reset ? 'Send reset link' : signup ? 'Create instructor account' : 'Sign in'}
      </button>
      {!signup && <button type="button" className="account-secondary-button" disabled={disabled} onClick={() => auth.setAuthMode(reset ? 'signin' : 'reset')}>
        {reset ? 'Back to sign in' : 'Forgot password?'}
      </button>}
    </form>
  </>
}

export function InstructorAccountDialog({
  auth,
  locked = false,
}: {
  auth: InstructorAccountAuthState
  locked?: boolean
}) {
  if (!auth.open) return null
  return (
    <div className="account-dialog-backdrop" onMouseDown={() => auth.setOpen(false)}>
      <section className="account-dialog" role="dialog" aria-modal="true" aria-label="Instructor cloud account" onMouseDown={(event) => event.stopPropagation()}>
        <div className="account-dialog-heading">
          <div><span>Cloud</span><h2>Instructor account</h2></div>
          <button type="button" className="account-close-button" onClick={() => auth.setOpen(false)} aria-label="Close account dialog"><span aria-hidden="true">×</span></button>
        </div>

        {auth.account ? (
          <div className="account-connected-card">
            <span>Connected instructor</span>
            <strong>{auth.account.email}</strong>
            <small>Cloud scenarios and teaching resources are private to this account.</small>
            <button type="button" className="account-secondary-button" disabled={auth.busy || locked} onClick={() => void auth.logout()}>Sign out</button>
            {locked && <p>Finish the current teaching session before changing accounts.</p>}
          </div>
        ) : (
          <>
            <InstructorAccountForm auth={auth} locked={locked} allowSignup />
            {locked && <p className="account-hint">Finish the current teaching session before changing accounts.</p>}
          </>
        )}
        {auth.message && <div className="account-message">{auth.message}</div>}
        {auth.error && <div className="account-error" role="alert">{auth.error}</div>}
      </section>
    </div>
  )
}
