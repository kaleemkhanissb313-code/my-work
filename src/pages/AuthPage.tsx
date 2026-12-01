import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { KeyRound, LogIn, Mail, ShieldCheck, UserPlus } from 'lucide-react'
import { Button, Card, Field, Input, PageHeader, Tabs } from '@/components/ui'
import { toast } from '@/components/feedback'
import { auth, authState } from '@/services/auth'
import { history, mfa, mfaState, refreshMfa } from '@/services/mfa'
import { cloudConfigured } from '@/services/supabase'
import { passwordStrength } from '@/lib/crypto'
import { isValidEmail } from '@/lib/format'
import { cn } from '@/lib/cn'

type Mode = 'signin' | 'signup' | 'reset' | 'update'

/**
 * The lit room behind the glass: a pull-cord lamp, its beam, and a robot that dims with it.
 * Purely decorative, so the robot is hidden from assistive technology; the cord is a real button
 * because it is interactive.
 */
function LoginScene({ children }: { children: React.ReactNode }) {
  const [lightsOff, setLightsOff] = useState(false)
  return (
    <div className={cn('login-scene login-room mx-auto w-full max-w-4xl', lightsOff && 'lights-off')}>
      <div className="login-left">
        <button
          type="button"
          className="lamp-cord"
          aria-pressed={!lightsOff}
          aria-label={lightsOff ? 'Turn the lamp on' : 'Turn the lamp off'}
          title="Pull the cord"
          onClick={() => setLightsOff((v) => !v)}
        />
        <div className="lamp-shade"><span className="lamp-bulb" /></div>
        <div className="light-beam" aria-hidden />
        <div className="robot" aria-hidden>
          <div className="robot-eyes"><span className="robot-eye" /><span className="robot-eye" /></div>
          <div className="robot-smile" />
        </div>
      </div>
      <div className="flex flex-col justify-center p-6 sm:p-9">{children}</div>
    </div>
  )
}

export function AuthPage() {
  const [params] = useSearchParams()
  const [mode, setMode] = useState<Mode>((params.get('mode') as Mode) || 'signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  /** Set after a correct password when the account has 2FA: the session is still only aal1. */
  const [needCode, setNeedCode] = useState(false)
  const [code, setCode] = useState('')
  const nav = useNavigate()
  const { session } = authState.use()

  if (!cloudConfigured) return (
    <div className="mx-auto max-w-lg">
      <PageHeader title="Accounts" icon={KeyRound} />
      <Card><p className="text-sm text-muted">Cloud accounts are not configured on this installation. The app works fully offline in local mode. An administrator can enable accounts by setting <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> and applying the database migrations (see <code>docs/CLOUD-SETUP.md</code>).</p>
        <Link to="/" className="btn btn-soft mt-3 h-10 px-4 text-sm">Back to dashboard</Link></Card>
    </div>
  )

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null); setInfo(null)
    if (mode !== 'update' && !isValidEmail(email)) return setErr('Enter a valid email address.')
    if ((mode === 'signup' || mode === 'update') && password.length < 8) return setErr('Use at least 8 characters for your password.')
    setBusy(true)
    try {
      if (mode === 'signin') {
        await auth.signIn(email, password)
        // The password alone leaves the session at aal1. With 2FA on, the protected tables stay closed
        // until the code is verified, so ask for it here instead of pretending sign-in finished.
        await refreshMfa()
        if (mfaState.get().challengeNeeded) { setNeedCode(true); setPassword(''); return }
        await history.record('sign_in').catch(() => {})
        toast('Signed in'); nav('/settings')
      }
      else if (mode === 'signup') { await auth.signUp(email, password, name); setInfo('Check your email to confirm your account, then sign in.') }
      else if (mode === 'reset') { await auth.resetPassword(email); setInfo('If an account exists for that email, a reset link has been sent.') }
      else { await auth.updatePassword(password); toast('Password updated'); nav('/') }
    } catch (e2) { setErr((e2 as Error).message) } finally { setBusy(false) }
  }
  const st = passwordStrength(password)

  const submitCode = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null); setBusy(true)
    try {
      await mfa.verifyCurrent(code)
      await history.record('sign_in').catch(() => {})
      toast('Signed in'); nav('/settings')
    } catch (e2) { setErr((e2 as Error).message); setCode('') } finally { setBusy(false) }
  }

  // Second step of sign-in: the password was correct, but the session is not fully authenticated yet.
  if (needCode) return (
    <LoginScene>
      <h2 className="mb-1 text-2xl font-bold">Two-factor <span className="text-accent">check.</span></h2>
      <p className="mb-6 text-xs text-muted">Enter the 6-digit code from your authenticator app.</p>
      <form onSubmit={submitCode} className="space-y-3" noValidate>
        <Field label="Authentication code" htmlFor="au-mfa" error={err}
          hint="Your private data stays locked until this code is verified — on the server, not just here.">
          <Input id="au-mfa" autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6}
            placeholder="123456" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
        </Field>
        <Button type="submit" variant="primary" loading={busy} disabled={code.length !== 6} className="h-12 w-full">
          <ShieldCheck className="h-4 w-4" /> Verify
        </Button>
        <Button variant="ghost" className="w-full" onClick={async () => {
          await auth.signOut('local'); setNeedCode(false); setCode(''); setErr(null)
        }}>Cancel and sign out</Button>
      </form>
    </LoginScene>
  )

  const heading = { signin: 'Welcome', signup: 'Create', reset: 'Reset', update: 'New' }[mode]
  const headingAccent = { signin: 'Back.', signup: 'account.', reset: 'password.', update: 'password.' }[mode]

  return (
    <LoginScene>
      <h2 className="text-2xl font-bold sm:text-3xl">{heading} <span className="text-accent">{headingAccent}</span></h2>
      <p className="mb-5 mt-1 text-xs text-muted">Pull the cord to illuminate your path</p>

      {session && mode !== 'update' && (
        <p className="mb-4 text-xs text-muted">
          Signed in as <b className="text-fg">{session.user.email}</b> · <Link className="text-accent" to="/security">Manage account</Link>
        </p>
      )}

      {mode !== 'update' && (
        <Tabs label="Account" value={mode} onChange={(m) => { setMode(m); setErr(null); setInfo(null) }} tabs={[
          { id: 'signin', label: 'Sign in', icon: LogIn }, { id: 'signup', label: 'Create account', icon: UserPlus }, { id: 'reset', label: 'Forgot password', icon: Mail },
        ]} />
      )}

      <form onSubmit={submit} className="space-y-3" noValidate>
        {mode === 'signup' && <Field label="Name" htmlFor="au-name"><Input id="au-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></Field>}
        {mode !== 'update' && <Field label="Email" htmlFor="au-email"><Input id="au-email" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>}
        {mode !== 'reset' && (
          <Field label={mode === 'update' ? 'New password' : 'Password'} htmlFor="au-pw" hint={mode !== 'signin' && password ? `Strength: ${st.label}` : undefined}>
            <Input id="au-pw" type="password" autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
        )}
        {err && <p className="text-sm text-danger" role="alert">{err}</p>}
        {info && <p className="text-sm text-ok" role="status">{info}</p>}
        <Button type="submit" variant="primary" loading={busy} className="h-12 w-full text-sm font-bold tracking-wide">
          {{ signin: 'SIGN IN →', signup: 'CREATE ACCOUNT →', reset: 'SEND RESET LINK →', update: 'UPDATE PASSWORD →' }[mode]}
        </Button>
      </form>
    </LoginScene>
  )
}
