import { useCallback, useEffect, useState } from 'react'
import { History, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react'
import { Badge, Button, Card, CardTitle } from '@/components/ui'
import { history, useMfa, type LoginEvent } from '@/services/mfa'

const LABEL: Record<string, string> = {
  sign_in: 'Signed in',
  sign_out: 'Signed out',
  mfa_passed: 'Two-factor code accepted',
  mfa_failed: 'Two-factor code rejected',
  password_changed: 'Password changed',
  sessions_revoked: 'All sessions revoked',
}

const TONE: Record<string, 'ok' | 'warn' | 'danger' | 'muted'> = {
  sign_in: 'ok', mfa_passed: 'ok', mfa_failed: 'danger', sessions_revoked: 'warn', password_changed: 'warn',
}

/**
 * Login and security history for this account.
 *
 * Entries are written by `public.record_login()`, which stamps the server's own time and the session's real
 * assurance level — the browser cannot claim it used two-factor when it did not. The table has no insert
 * policy, so nothing else can write to it.
 */
export function LoginHistory() {
  const mfa = useMfa()
  const [rows, setRows] = useState<LoginEvent[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setBusy(true)
    try { setRows(await history.list(50)); setError(null) }
    catch (e) { setRows([]); setError((e as Error).message) }
    finally { setBusy(false) }
  }, [])

  useEffect(() => { void load() }, [load])

  return (
    <Card className="lg:col-span-2">
      <CardTitle icon={History} action={<Button size="sm" variant="soft" icon={RefreshCw} loading={busy} onClick={() => void load()}>Refresh</Button>}>
        Login history
      </CardTitle>

      <p className="mb-3 flex flex-wrap items-center gap-2 text-sm text-muted">
        {mfa.enrolled
          ? <><ShieldCheck className="h-4 w-4 text-ok" aria-hidden />Two-factor authentication is on. This session is <Badge tone={mfa.current === 'aal2' ? 'ok' : 'warn'}>{mfa.current}</Badge></>
          : <><ShieldAlert className="h-4 w-4 text-warn" aria-hidden />Two-factor authentication is off — your password is the only barrier to this account.</>}
      </p>

      {error && <p className="text-sm text-danger" role="alert">{error}</p>}

      {!error && rows?.length === 0 && (
        <p className="text-sm text-muted">No sign-ins recorded yet. New sign-ins will appear here.</p>
      )}

      {!!rows?.length && (
        <ul className="divide-y divide-line text-sm">
          {rows.map((e) => (
            <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
              <span className="min-w-0">
                <Badge tone={TONE[e.kind] ?? 'muted'}>{LABEL[e.kind] ?? e.kind}</Badge>
                <span className="ms-2 text-muted">
                  {e.device_label !== '—' ? e.device_label : 'Unregistered device'}
                  {e.platform && ` · ${e.platform}`}
                  {e.aal === 'aal2' && ' · two-factor'}
                </span>
              </span>
              <time className="shrink-0 text-xs text-muted" dateTime={e.at}>{new Date(e.at).toLocaleString()}</time>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-3 text-xs text-muted">
        Supabase does not expose a list of individual active sessions to the browser, so there is no
        per-session revoke button. “Sign out all devices” above revokes every session at once, which is the
        action that actually exists.
      </p>
    </Card>
  )
}
