import { supabase } from '../../session/supabase'
import { isPermanentInstructor } from './InstructorAccountService'

export function isRecoveryRoute({ search, hash }: Pick<Location, 'search' | 'hash'>) {
  const query = new URLSearchParams(search)
  const fragment = new URLSearchParams(hash.slice(1))
  return query.get('passwordRecovery') === '1' || fragment.get('type') === 'recovery' ||
    fragment.get('error_code') === 'otp_expired' || query.get('error_code') === 'otp_expired'
}

// Listen before React mounts. A URL marker, INITIAL_SESSION or ordinary sign-in
// alone must never authorise a password change.
export function watchPasswordRecovery() {
  let userId: string | null = null
  let status: 'waiting' | 'ready' | 'invalid' = 'waiting'
  const listeners = new Set<() => void>()
  const publish = () => listeners.forEach(listener => listener())
  const invalidate = () => {
    clearTimeout(timer)
    userId = null
    status = 'invalid'
    publish()
  }
  const timer = setTimeout(() => {
    if (status === 'waiting') invalidate()
  }, 15000)
  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY' && session && isPermanentInstructor(session.user)) {
      clearTimeout(timer)
      userId = session.user.id
      status = 'ready'
      publish()
    } else if (event === 'PASSWORD_RECOVERY' || event === 'SIGNED_OUT' || (userId && session?.user.id !== userId)) {
      invalidate()
    }
  })
  void supabase.auth.initialize().then(({ error }) => {
    if (error) invalidate()
  }).catch(invalidate)

  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    snapshot: () => status,
    async update(password: string, confirmation: string) {
      if (!userId || password.length < 8 || password !== confirmation) throw new Error('Invalid recovery request.')
      const expected = userId
      const { data: current, error } = await supabase.auth.getUser()
      if (error || !isPermanentInstructor(current.user) || userId !== expected || current.user.id !== expected) {
        invalidate()
        throw new Error('Invalid recovery session.')
      }
      const result = await supabase.auth.updateUser({ password })
      if (result.error) throw result.error
      userId = null
      data.subscription.unsubscribe()
      // The update has committed, even if the separate sign-out request fails.
      try {
        const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
        return { signedOut: !signOutError }
      } catch {
        return { signedOut: false }
      }
    },
  }
}
