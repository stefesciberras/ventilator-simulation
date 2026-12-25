import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const instructor = { id: 'one', email: 'test@example.invalid' }
const anonymous = { id: 'guest', is_anonymous: true }
let user = instructor
let callback
let reset
let updated = 0
let signOutError = null
let initializationError = null
globalThis.window = { location: { origin: 'https://example.invalid' } }
globalThis.mockAuth = {
  onAuthStateChange: fn => {
    callback = fn
    return { data: { subscription: { unsubscribe: () => { callback = null } } } }
  },
  initialize: async () => ({ error: initializationError }),
  getSession: async () => ({ data: { session: user ? { user } : null } }),
  getUser: async () => ({ data: { user } }),
  signInWithPassword: async args => {
    assert.deepEqual(args, { email: instructor.email, password: 'legacy' })
    return { data: { user } }
  },
  resetPasswordForEmail: async (email, options) => {
    reset = { email, ...options }
    return { error: null }
  },
  updateUser: async ({ password }) => {
    assert.equal(password, 'new-password')
    updated++
    return { error: null }
  },
  signOut: async () => ({ error: signOutError }),
}
const { outputFiles } = await build({
  stdin: {
    contents: [
      "export * from './src/teaching/account/InstructorAccountService.ts'",
      "export * from './src/teaching/account/InstructorPasswordRecovery.ts'",
      "export * from './src/components/InstructorAccountAuth.tsx'",
    ].join('\n'),
    resolveDir: process.cwd(),
  },
  bundle: true, platform: 'node', format: 'esm', jsx: 'automatic', write: false,
  loader: { '.css': 'empty' },
  plugins: [{
    name: 'stub-supabase',
    setup(build) {
      build.onResolve({ filter: /session\/supabase$/ }, () => ({ path: 'stub', namespace: 'stub' }))
      build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const supabase = { auth: globalThis.mockAuth }' }))
    },
  }],
})
const auth = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
const form = authMode => renderToStaticMarkup(createElement(auth.InstructorAccountForm, {
  auth: { authMode, email: '', password: '', setPassword() {}, setEmail() {} },
}))
assert.match(form('signin'), /Forgot password\?/)
assert.doesNotMatch(form('signin'), /minLength/i)
assert.match(form('signup'), /minLength="8"/i)
assert.match(form('reset'), /Send reset link/)
assert.doesNotMatch(form('reset'), /type="password"/)
assert.equal(await auth.signInInstructor(' test@example.invalid ', 'legacy'), instructor)
assert.equal(await auth.getInstructorAccount(), instructor)
user = anonymous
assert.equal(await auth.getInstructorAccount(), null)
await assert.rejects(auth.signInInstructor(instructor.email, 'legacy'))
user = null
assert.equal(await auth.getInstructorAccount(), null)
user = instructor
await auth.requestInstructorPasswordReset(' test@example.invalid ')
assert.deepEqual(reset, { email: instructor.email, redirectTo: window.location.origin })
assert.match(auth.instructorAuthError({ code: 'email_not_confirmed' }, ''), /Confirm/)
assert.match(auth.instructorAuthError({ status: 429 }, ''), /Too many/)
assert.equal(auth.isRecoveryRoute({ search: '', hash: '#type=recovery' }), true)
assert.equal(auth.isRecoveryRoute({ search: '', hash: '#error_code=otp_expired' }), true)
assert.equal(auth.isRecoveryRoute({ search: '', hash: '#type=signup' }), false)

const recovery = auth.watchPasswordRecovery()
callback('INITIAL_SESSION', { user })
callback('SIGNED_IN', { user })
assert.equal(recovery.snapshot(), 'waiting')
await assert.rejects(recovery.update('new-password', 'new-password'))
callback('PASSWORD_RECOVERY', { user: anonymous })
assert.equal(recovery.snapshot(), 'invalid')
callback('PASSWORD_RECOVERY', { user })
assert.equal(recovery.snapshot(), 'ready')
await assert.rejects(recovery.update('short', 'short'))
await assert.rejects(recovery.update('new-password', 'different'))
user = { ...instructor, id: 'another' }
await assert.rejects(recovery.update('new-password', 'new-password'))
assert.equal(recovery.snapshot(), 'invalid')
assert.equal(updated, 0)
user = instructor
callback('PASSWORD_RECOVERY', { user })
callback('SIGNED_OUT', null)
await assert.rejects(recovery.update('new-password', 'new-password'))
callback('PASSWORD_RECOVERY', { user })
assert.deepEqual(await recovery.update('new-password', 'new-password'), { signedOut: true })
assert.equal(updated, 1)
await assert.rejects(recovery.update('new-password', 'new-password'))
signOutError = new Error('offline')
const second = auth.watchPasswordRecovery()
callback('PASSWORD_RECOVERY', { user })
assert.deepEqual(await second.update('new-password', 'new-password'), { signedOut: false })
initializationError = new Error('expired')
const expired = auth.watchPasswordRecovery()
await Promise.resolve()
assert.equal(expired.snapshot(), 'invalid')
assert.equal(updated, 2)
console.log('Instructor sign-in and password recovery regressions passed.')
