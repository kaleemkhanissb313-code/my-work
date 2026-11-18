/**
 * Two-factor authentication (TOTP) and login history.
 *
 * Supabase handles enrollment and code verification. The part that matters for security is *enforcement*:
 * `signInWithPassword` hands back a working session at assurance level **aal1** even when the account has a
 * verified factor. Until the code is entered the session is only half-authenticated.
 *
 * So there are two layers:
 *  - this file drives the interface (ask for the code, show the state);
 *  - `public.mfa_satisfied()` enforces it in Postgres as a restrictive policy on every business table, so a
 *    session stuck at aal1 cannot read a single row even if it calls the REST API directly.
 */
import { createStore } from '@/lib/store'
import { cloudConfigured, supabase } from './supabase'
import { authState } from './auth'
import { deviceToken } from './devices'

export type Aal = 'aal1' | 'aal2'

export interface MfaState {
  loading: boolean
  /** The account has a verified TOTP factor. */
  enrolled: boolean
  /** Current assurance level of this session. */
  current: Aal
  /** Highest level this account can reach — 'aal2' once a factor is verified. */
  next: Aal
  /** Signed in, 2FA on, code not entered yet: the session is half-authenticated. */
  challengeNeeded: boolean
}

export interface LoginEvent { id: number; kind: string; aal: Aal; platform: string; device_label: string; at: string }

export interface TotpFactor { id: string; status: string; friendly_name?: string }

export const mfaState = createStore<MfaState>({
  loading: cloudConfigured, enrolled: false, current: 'aal1', next: 'aal1', challengeNeeded: false,
})

const need = () => {
  const sb = supabase()
  if (!sb) throw new Error('Cloud accounts are not configured on this installation.')
  return sb
}

/** Re-read this session's assurance level and publish whether a code is still owed. */
export async function refreshMfa(): Promise<void> {
  const sb = supabase()
  if (!sb) return
  if (!authState.get().session) {
    mfaState.set({ loading: false, enrolled: false, current: 'aal1', next: 'aal1', challengeNeeded: false })
    return
  }
  const { data, error } = await sb.auth.mfa.getAuthenticatorAssuranceLevel()
  if (error || !data) {
    mfaState.set((s) => ({ ...s, loading: false }))
    return
  }
  const current = (data.currentLevel ?? 'aal1') as Aal
  const next = (data.nextLevel ?? 'aal1') as Aal
  mfaState.set({
    loading: false,
    enrolled: next === 'aal2',
    current,
    next,
    challengeNeeded: next === 'aal2' && current !== 'aal2',
  })
}

let started = false
export function initMfa() {
  if (!cloudConfigured || started) return
  started = true
  authState.subscribe(() => void refreshMfa())
  void refreshMfa()
}

/** The verified TOTP factor to challenge, if any. */
async function verifiedFactor(): Promise<TotpFactor | null> {
  const { data } = await need().auth.mfa.listFactors()
  return ((data?.totp ?? []) as TotpFactor[]).find((f) => f.status === 'verified') ?? null
}

export const mfa = {
  async factors(): Promise<TotpFactor[]> {
    const { data, error } = await need().auth.mfa.listFactors()
    if (error) throw new Error(error.message)
    return (data?.totp ?? []) as TotpFactor[]
  },

  /** Step 1 of enrollment: returns the QR image and the manual secret. */
  async enroll() {
    const { data, error } = await need().auth.mfa.enroll({
      factorType: 'totp', friendlyName: `Authenticator ${new Date().toLocaleDateString()}`,
    })
    if (error || !data || data.type !== 'totp') {
      throw new Error('Could not start 2FA enrollment. Check that MFA is enabled for your Supabase project.')
    }
    return { id: data.id, qr: data.totp.qr_code, secret: data.totp.secret }
  },

  /** Step 2 of enrollment, and also the sign-in challenge: verify a 6-digit code. */
  async verify(factorId: string, code: string) {
    const sb = need()
    const { data: ch, error: e1 } = await sb.auth.mfa.challenge({ factorId })
    if (e1 || !ch) throw new Error('Could not start the verification challenge.')
    const { error } = await sb.auth.mfa.verify({ factorId, challengeId: ch.id, code: code.trim() })
    if (error) {
      await history.record('mfa_failed').catch(() => {})
      throw new Error('That code is not valid. Check your authenticator app’s clock and try again.')
    }
    await refreshMfa()
    await history.record('mfa_passed').catch(() => {})
  },

  /** Sign-in challenge: verify against whichever factor is enrolled. */
  async verifyCurrent(code: string) {
    const f = await verifiedFactor()
    if (!f) throw new Error('No authenticator is set up on this account.')
    await this.verify(f.id, code)
  },

  async unenroll(factorId: string) {
    const { error } = await need().auth.mfa.unenroll({ factorId })
    if (error) throw new Error('Could not remove the factor. You may need to enter a current code first.')
    await refreshMfa()
  },
}

const platformHint = () => `${navigator.platform || 'Unknown'} · ${navigator.language}`

export const history = {
  /** Append a security event. The server stamps the time and the session's real assurance level. */
  async record(kind: 'sign_in' | 'sign_out' | 'mfa_passed' | 'mfa_failed' | 'password_changed' | 'sessions_revoked') {
    const sb = supabase()
    if (!sb || !authState.get().session) return
    await sb.rpc('record_login', { p_kind: kind, p_token: deviceToken(), p_platform: platformHint() })
  },
  async list(limit = 50): Promise<LoginEvent[]> {
    const { data, error } = await need().rpc('login_history', { p_limit: limit })
    if (error) {
      throw new Error(/function|does not exist|schema cache/i.test(error.message)
        ? 'Apply the latest database migration to see login history.'
        : error.message)
    }
    return (data ?? []) as LoginEvent[]
  },
}

export const useMfa = () => mfaState.use()
