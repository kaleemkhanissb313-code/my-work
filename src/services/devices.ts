/**
 * Per-device identity used by the security log. The token is a random string kept in this browser's
 * localStorage; the server only ever stores its SHA-256 hash (supabase/migrations/20261117000001_devices.sql),
 * so Login History can say which device a sign-in came from.
 */
import { supabase } from './supabase'
import { authState } from './auth'

const TOKEN_KEY = 'app.deviceToken'

const randomToken = () => {
  const b = new Uint8Array(24)
  crypto.getRandomValues(b)
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
}

/** Stable id for this browser. Created on first use and reused afterwards. */
export function deviceToken(): string {
  try {
    const existing = localStorage.getItem(TOKEN_KEY)
    if (existing && existing.length >= 32) return existing
    const token = randomToken()
    localStorage.setItem(TOKEN_KEY, token)
    return token
  } catch {
    // Private mode or storage blocked: the session still works, it just is not recognised next time.
    return randomToken()
  }
}

const label = () => `${navigator.platform || 'Unknown'} · ${navigator.language}`

/** Register this device once the user is signed in, so sign-ins show a device name in Login History. */
export function initDevices() {
  const register = async () => {
    const sb = supabase()
    if (!sb || !authState.get().session) return
    try { await sb.rpc('register_device', { p_token: deviceToken(), p_label: label(), p_platform: navigator.userAgent.slice(0, 120) }) }
    catch { /* offline or not permitted: Login History simply shows no device name */ }
  }
  void register()
  authState.subscribe(() => void register())
}
