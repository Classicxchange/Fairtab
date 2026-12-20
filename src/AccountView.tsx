/**
 * AccountView — Circle user-controlled wallets (Google OAuth + email OTP).
 *
 * Google: Circle's own OAuth via W3SSdk.performLogin (no Firebase).
 * Email:  W3SSdk.verifyOtp opens Circle's hosted OTP UI.
 * No local private keys. Circle MPC handles all key management.
 *
 * Required frontend env vars:
 *   VITE_CIRCLE_APP_ID       — App ID from Circle Console > Wallets > User Controlled > Configurator
 *   VITE_GOOGLE_CLIENT_ID    — Google OAuth client ID (also registered in Circle Console)
 *
 * Required Vercel env vars (server-side only):
 *   CIRCLE_API_KEY           — Circle API key
 */

import { useState, useEffect, useRef, useCallback } from 'react'
import { motion } from 'framer-motion'
import { toast } from 'sonner'
import { Loader2, ShieldCheck, AlertTriangle, Mail } from 'lucide-react'
import type { W3SSdk as W3SSdkType } from '@circle-fin/w3s-pw-web-sdk'

// ── Env vars ──────────────────────────────────────────────────────────────────
const circleAppId    = import.meta.env.VITE_CIRCLE_APP_ID     as string | undefined
const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID  as string | undefined
export const circleConfigured = !!(circleAppId)

/**
 * Email sign-in needs an SMTP server set up in the Circle Console (Wallets > User Controlled >
 * Configurator > Authentication Methods > Email). Until that is done, keep this false so only
 * Google sign-in is shown. Set it to true once codes are being delivered.
 */
const EMAIL_SIGN_IN_ENABLED = false

// ── Types ─────────────────────────────────────────────────────────────────────
export interface AccountSession {
  address:        string
  username:       string
  email?:         string
  picture?:       string
  method:         'google' | 'email' | 'passkey' | 'seed-wallet'
  /** Kept for backwards compat with older session blobs */
  googleUid?:     string
  /** In-memory only — never stored */
  userToken?:     string
  encryptionKey?: string
}

// ── Session storage — address only, no secrets ────────────────────────────────
const SESSION_KEY = 'fairtab_circle_session_v1'

type StoredSession = Omit<AccountSession, 'userToken' | 'encryptionKey'>

export function saveSession(s: StoredSession) {
  // Never persist the Circle user token or encryption key: they live in memory only.
  const { userToken: _t, encryptionKey: _k, ...safe } = s as StoredSession & { userToken?: string; encryptionKey?: string }
  localStorage.setItem(SESSION_KEY, JSON.stringify(safe))
}

// Circle's user token lasts about an hour. Keep it (and the encryption key) in this browser for
// at most 55 minutes so a refresh or reopening the page does not force a new sign-in.
// Every transaction still needs the user's PIN.
const TOKENS_KEY = 'fairtab_circle_tokens_v1'
const TOKEN_LIFETIME_MS = 55 * 60 * 1000

function saveTokens(address: string, userToken: string, encryptionKey: string) {
  try {
    localStorage.setItem(TOKENS_KEY, JSON.stringify({ address, userToken, encryptionKey, exp: Date.now() + TOKEN_LIFETIME_MS }))
  } catch { /* ignore */ }
}

function loadTokens(address: string): { userToken: string; encryptionKey: string } | null {
  try {
    const raw = localStorage.getItem(TOKENS_KEY)
    if (!raw) return null
    const t = JSON.parse(raw) as { address: string; userToken: string; encryptionKey: string; exp: number }
    if (t.exp < Date.now() || t.address.toLowerCase() !== address.toLowerCase()) return null
    return { userToken: t.userToken, encryptionKey: t.encryptionKey }
  } catch { return null }
}

export function loadGoogleSession(): (StoredSession & { userToken?: string; encryptionKey?: string }) | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const stored = JSON.parse(raw) as StoredSession
    const tokens = stored.address ? loadTokens(stored.address) : null
    return tokens ? { ...stored, ...tokens } : stored
  } catch { return null }
}

// ── Return to the admin page after a Google sign-in started there ───────────
// Google sends the browser back to the site root, so the admin page leaves a short-lived
// note and the app reads it once the sign-in finishes. Only the admin path is allowed.
const RETURN_KEY = 'fairtab_return_to'

export function markReturnToAdmin() {
  try { localStorage.setItem(RETURN_KEY, JSON.stringify({ path: '/auth/admin', exp: Date.now() + 10 * 60 * 1000 })) } catch { /* ignore */ }
}

/** True while a sign-in started on the admin page is waiting to finish (without consuming the note). */
export function isReturningToAdmin(): boolean {
  try {
    const raw = localStorage.getItem(RETURN_KEY)
    if (!raw) return false
    const v = JSON.parse(raw) as { path?: string; exp?: number }
    return v.path === '/auth/admin' && (v.exp ?? 0) > Date.now()
  } catch { return false }
}

// The admin page keeps its own Circle sign-in, separate from the main app's, so signing in
// on the admin page never signs anyone in on the main page (and signing out is independent).
const ADMIN_SESSION_KEY = 'fairtab_admin_circle_v1'

export function saveAdminSession(s: AccountSession) {
  if (!s.userToken || !s.encryptionKey) return
  try {
    localStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify({
      address: s.address, username: s.username, email: s.email, method: s.method,
      userToken: s.userToken, encryptionKey: s.encryptionKey, exp: Date.now() + TOKEN_LIFETIME_MS,
    }))
  } catch { /* ignore */ }
}

export function loadAdminSession(): AccountSession | null {
  try {
    const raw = localStorage.getItem(ADMIN_SESSION_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as AccountSession & { exp: number }
    if (!v.address || v.exp < Date.now()) return null
    const { exp: _exp, ...session } = v
    return session
  } catch { return null }
}

export function clearAdminSession() {
  try { localStorage.removeItem(ADMIN_SESSION_KEY) } catch { /* ignore */ }
}

export function takeReturnToAdmin(): string | null {
  try {
    const raw = localStorage.getItem(RETURN_KEY)
    if (!raw) return null
    localStorage.removeItem(RETURN_KEY)
    const v = JSON.parse(raw) as { path?: string; exp?: number }
    return v.path === '/auth/admin' && (v.exp ?? 0) > Date.now() ? v.path : null
  } catch { return null }
}

export function clearGoogleSession() {
  localStorage.removeItem(SESSION_KEY)
  try { localStorage.removeItem(TOKENS_KEY) } catch { /* ignore */ }
}

// ── Cookie helpers (deviceToken must survive OAuth page redirect) ─────────────
function setCookie(name: string, value: string, days = 1) {
  const exp = new Date(Date.now() + days * 864e5).toUTCString()
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${exp}; path=/; SameSite=Lax`
}
function getCookie(name: string): string {
  return document.cookie.split('; ').reduce<string>((acc, c) => {
    const [k, v] = c.split('=')
    return k === name ? decodeURIComponent(v ?? '') : acc
  }, '')
}
function delCookie(name: string) {
  document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/`
}

/** True when the page was just reloaded by Google's redirect back to the app mid sign-in. */
export function isOAuthReturn(): boolean {
  if (typeof window === 'undefined') return false
  const params = window.location.hash + '&' + window.location.search
  return !!getCookie('fairtab_dt') && /(?:^|[#&?])(id_token|code|state)=/.test(params)
}

// ── Quick self-check shown when Circle's sign-in helper does not answer ─────────
// The SDK reports only "Failed to receive deviceId". This checks the three things that
// usually cause it, so the user (and support) can see which one it is.
const CIRCLE_FRAME_URL = 'https://pw-auth.circle.com'

async function circleFrameReport(): Promise<string> {
  const lines: string[] = []
  const t0 = performance.now()
  try {
    await fetch(CIRCLE_FRAME_URL + '/', { mode: 'no-cors', cache: 'no-store' })
    lines.push(`1. Circle reachable: yes (${Math.round(performance.now() - t0)} ms)`)
  } catch {
    lines.push('1. Circle reachable: NO (the request was blocked or failed)')
  }

  // The helper page also needs its own scripts and Google Fonts. Test each address on its own.
  const probe = async (url: string): Promise<string> => {
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), 7000)
    const t = performance.now()
    try {
      await fetch(url, { mode: 'no-cors', cache: 'no-store', signal: ctl.signal })
      return `yes (${Math.round(performance.now() - t)} ms)`
    } catch (e) {
      return (e as Error)?.name === 'AbortError' ? 'TIMED OUT (no answer in 7 s)' : 'BLOCKED'
    } finally { clearTimeout(timer) }
  }
  const origin = `${window.location.protocol}//${window.location.host}`
  const probes = Promise.all([
    probe(`${CIRCLE_FRAME_URL}/device-id?origin=${origin}`),
    probe(`${CIRCLE_FRAME_URL}/_next/static/chunks/probe.js`),
    probe('https://fonts.googleapis.com/css2?family=Inter'),
    probe('https://fonts.gstatic.com/'),
  ])

  const frame = await new Promise<string>(resolve => {
    const f = document.createElement('iframe')
    f.style.display = 'none'
    let loaded = false
    const finish = (m: string) => { window.removeEventListener('message', onMsg); f.remove(); resolve(m) }
    const onMsg = (e: MessageEvent) => {
      const d = e.data as { onFrameReady?: boolean; deviceId?: string } | null
      if (e.origin === CIRCLE_FRAME_URL && (d?.onFrameReady || d?.deviceId)) finish('2. Circle frame answered: yes')
    }
    window.addEventListener('message', onMsg)
    f.onload = () => { loaded = true }
    f.src = `${CIRCLE_FRAME_URL}/device-id?origin=${window.location.protocol}//${window.location.host}`
    document.body.appendChild(f)
    setTimeout(() => finish(loaded
      ? '2. Circle frame answered: NO (it loaded but stayed silent)'
      : '2. Circle frame answered: NO (it did not load)'), 8000)
  })
  lines.push(frame)
  const [pageAddr, scriptAddr, fontsCss, fontsFiles] = await probes
  lines.push(`   Helper page address: ${pageAddr}`)
  lines.push(`   Helper scripts address: ${scriptAddr}`)
  lines.push(`   Google Fonts: ${fontsCss}; font files: ${fontsFiles}`)

  let storage = 'yes'
  try { localStorage.setItem('__t', '1'); localStorage.removeItem('__t') } catch { storage = 'NO' }
  lines.push(`3. Browser storage: ${storage}, cookies: ${navigator.cookieEnabled ? 'yes' : 'NO'}, secure page: ${window.isSecureContext ? 'yes' : 'NO'}, inside a frame: ${window.top !== window.self ? 'YES' : 'no'}`)
  lines.push(`4. Browser: ${navigator.userAgent.slice(0, 110)}`)
  return lines.join('\n')
}

// ── Google icon ───────────────────────────────────────────────────────────────
function GoogleIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      <path d="M44.5 20H24v8.5h11.8C34.7 33.9 30.1 37 24 37c-7.2 0-13-5.8-13-13s5.8-13 13-13c3.1 0 5.9 1.1 8.1 2.9l6.4-6.4C34.6 4.1 29.6 2 24 2 11.8 2 2 11.8 2 24s9.8 22 22 22c11 0 21-8 21-22 0-1.3-.2-2.7-.5-4z" fill="#FFC107"/>
      <path d="M6.3 14.7l7 5.1C15.2 16.1 19.3 13 24 13c3.1 0 5.9 1.1 8.1 2.9l6.4-6.4C34.6 4.1 29.6 2 24 2 16.3 2 9.7 7.4 6.3 14.7z" fill="#FF3D00"/>
      <path d="M24 46c5.5 0 10.5-2 14.3-5.4l-6.6-5.6C29.5 36.9 26.9 38 24 38c-6 0-11.1-4-13-9.5l-7 5.3C7.8 41.8 15.4 46 24 46z" fill="#4CAF50"/>
      <path d="M44.5 20H24v8.5h11.8c-.8 2.4-2.4 4.5-4.4 6l6.6 5.6C41.1 37.1 45 31 45 24c0-1.3-.2-2.7-.5-4z" fill="#1976D2"/>
    </svg>
  )
}

// ── Props ─────────────────────────────────────────────────────────────────────
interface AccountViewProps {
  session: AccountSession | null
  onSignedIn: (s: AccountSession) => void
  onSignOut: () => void
  /** Used on the admin page: keep this sign-in out of the main app's storage. */
  adminMode?: boolean
  /** Called just before the user is sent to Google (the admin page leaves its return note here). */
  onBeforeGoogle?: () => void
}

type Step = 'choose' | 'email-input' | 'loading' | 'done'

// ── Main component ─────────────────────────────────────────────────────────────
export function AccountView({ session, onSignedIn, onSignOut, adminMode, onBeforeGoogle }: AccountViewProps) {
  const sdkRef = useRef<W3SSdkType | null>(null)
  const returningFromGoogle = useRef(!session && isOAuthReturn()).current
  const [step, setStep]       = useState<Step>(session ? 'done' : returningFromGoogle ? 'loading' : 'choose')
  const [error, setError]     = useState<string | null>(null)
  const [email, setEmail]     = useState('')
  const [loadMsg, setLoadMsg] = useState(returningFromGoogle ? 'Completing Google sign-in…' : '')
  const [diag, setDiag] = useState<string | null>(null)

  // If Google sent us back but the sign-in never completes, let the user try again.
  useEffect(() => {
    if (!returningFromGoogle) return
    const t = window.setTimeout(() => {
      setStep(cur => {
        if (cur !== 'loading' || authRef.current) return cur
        setError('Google sign-in did not complete. Please try again.')
        return 'choose'
      })
    }, 20000)
    return () => window.clearTimeout(t)
  }, [returningFromGoogle])

  // In-memory only — never stored in state that serialises
  const authRef = useRef<{ userToken: string; encryptionKey: string } | null>(null)

  // ── Create or load wallet after login completes ────────────────────────────
  const finishInit = useCallback(async (userToken: string, encKey: string, emailUsed?: string) => {
    const sdk = sdkRef.current
    if (!sdk) { setError('SDK not ready'); setStep('choose'); return }

    setStep('loading'); setLoadMsg('Setting up your wallet…'); setError(null)
    authRef.current = { userToken, encryptionKey: encKey }

    try {
      // Initialize user + wallet (or fetch existing)
      const initRes = await fetch('/api/wallet/initialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userToken }),
      })
      const initData = await initRes.json() as {
        challengeId?: string
        alreadyInitialized?: boolean
        error?: string
      }
      if (initData.error) throw new Error(initData.error)

      if (initData.challengeId) {
        setLoadMsg('Creating your wallet…')
        await new Promise<void>((resolve, reject) => {
          sdk.setAuthentication({ userToken, encryptionKey: encKey })
          sdk.execute(initData.challengeId!, (err) => {
            if (err) reject(new Error((err as Error).message ?? 'Wallet creation failed'))
            else resolve()
          })
        })
      }

      setLoadMsg('Loading wallet…')
      // A freshly created wallet can take a few seconds to appear, so retry briefly.
      let walletAddress = ''
      for (let attempt = 0; attempt < 6 && !walletAddress; attempt++) {
        if (attempt > 0) await new Promise<void>(r => setTimeout(r, 2000))
        const listRes = await fetch('/api/wallet/list', { headers: { 'x-user-token': userToken } })
        const listData = await listRes.json() as { wallets?: { address: string }[]; error?: string }
        if (listData.error) throw new Error(listData.error)
        walletAddress = listData.wallets?.[0]?.address ?? ''
      }
      if (!walletAddress) throw new Error('No wallet found. Please try again.')

      const sess: AccountSession = {
        address:       walletAddress,
        username:      emailUsed ? emailUsed.split('@')[0] : 'Circle User',
        email:         emailUsed || undefined,
        method:        emailUsed ? 'email' : 'google',
        userToken,
        encryptionKey: encKey,
      }
      if (adminMode || isReturningToAdmin()) {
        // Started on the admin page: keep it out of the main app's storage.
        saveAdminSession(sess)
      } else {
        saveSession({ address: sess.address, username: sess.username, email: sess.email, method: sess.method })
        saveTokens(sess.address, userToken, encKey)
      }
      onSignedIn(sess)
      setStep('done')
      toast.success(`Wallet ready — ${walletAddress.slice(0, 6)}…${walletAddress.slice(-4)}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setStep('choose')
    }
  }, [onSignedIn, adminMode])

  // ── SDK init — runs once ────────────────────────────────────────────────────
  useEffect(() => {
    if (!circleAppId) return
    let cancelled = false

    void (async () => {
      try {
        const { W3SSdk } = await import('@circle-fin/w3s-pw-web-sdk')
        const deviceToken    = getCookie('fairtab_dt')
        const deviceEncKey   = getCookie('fairtab_dek')

        const onLoginComplete = (_err: unknown, result: unknown) => {
          if (cancelled) return
          if (_err) {
            const msg = (_err as Error).message ?? 'Unknown'
            // A stale device id: forget it so the next attempt starts fresh.
            if (/device id/i.test(msg)) { delCookie('fairtab_did'); delCookie('fairtab_dt'); delCookie('fairtab_dek') }
            setError('Login failed: ' + msg + (/device id/i.test(msg) ? '. Please try signing in again.' : ''))
            setStep('choose')
            return
          }
          const { userToken, encryptionKey } = result as { userToken: string; encryptionKey: string }
          delCookie('fairtab_dt'); delCookie('fairtab_dek')
          void finishInit(userToken, encryptionKey, email || undefined)
        }

        const sdk = new W3SSdk(
          {
            appSettings: { appId: circleAppId },
            loginConfigs: {
              deviceToken,
              deviceEncryptionKey: deviceEncKey,
              ...(googleClientId ? {
                google: {
                  clientId: googleClientId,
                  redirectUri: window.location.origin,
                  selectAccountPrompt: true,
                },
              } : {}),
            },
          },
          onLoginComplete,
        )
        sdkRef.current = sdk
        // When Google just redirected back, the SDK is already verifying the login
        // in its own frame. Asking for the device id here would open a second frame
        // and cancel that verification, so it is skipped.
        if (!returningFromGoogle) {
          const id = await sdk.getDeviceId()
          if (!getCookie('fairtab_did')) setCookie('fairtab_did', id, 30)
        }
      } catch {
        if (!cancelled) setError('Failed to initialise Circle SDK')
      }
    })()

    return () => { cancelled = true }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── Google sign-in ─────────────────────────────────────────────────────────
  const handleGoogleSignIn = useCallback(async () => {
    const sdk = sdkRef.current
    if (!sdk || !circleAppId || !googleClientId) return
    setStep('loading'); setLoadMsg('Connecting to Google…'); setError(null); setDiag(null)
    onBeforeGoogle?.()
    try {
      // Always ask Circle for the live device id: a saved one can be stale (cleared
      // browser storage, new browser profile) and Circle then reports it as not found.
      const deviceId = await sdk.getDeviceId()
      setCookie('fairtab_did', deviceId, 30)
      const dtRes = await fetch('/api/wallet/device-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId }),
      })
      const dtData = await dtRes.json() as {
        deviceToken?: string
        deviceEncryptionKey?: string
        error?: string
      }
      if (dtData.error) throw new Error(dtData.error)
      setCookie('fairtab_dt',  dtData.deviceToken!,           1)
      setCookie('fairtab_dek', dtData.deviceEncryptionKey!,   1)

      const { W3SSdk } = await import('@circle-fin/w3s-pw-web-sdk')
      const onLoginComplete = (_err: unknown, result: unknown) => {
        if (_err) { setError('Google login failed'); setStep('choose'); return }
        const { userToken, encryptionKey } = result as { userToken: string; encryptionKey: string }
        delCookie('fairtab_dt'); delCookie('fairtab_dek')
        void finishInit(userToken, encryptionKey, undefined)
      }
      const freshSdk = new W3SSdk(
        {
          appSettings: { appId: circleAppId },
          loginConfigs: {
            deviceToken:         dtData.deviceToken!,
            deviceEncryptionKey: dtData.deviceEncryptionKey!,
            google: {
              clientId:            googleClientId,
              redirectUri:         window.location.origin,
              selectAccountPrompt: true,
            },
          },
        },
        onLoginComplete,
      )
      sdkRef.current = freshSdk
      await freshSdk.getDeviceId()
      const { SocialLoginProvider } = await import('@circle-fin/w3s-pw-web-sdk/dist/src/types')
      void freshSdk.performLogin(SocialLoginProvider.GOOGLE)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setError(/deviceId/i.test(msg)
        ? "Circle's sign-in helper did not respond in this browser. The quick check below shows why."
        : msg)
      if (/deviceId/i.test(msg)) { setDiag('Running a quick check…'); void circleFrameReport().then(setDiag) }
      setStep('choose')
    }
  }, [finishInit, onBeforeGoogle])

  // ── Email OTP: request OTP then open Circle's hosted OTP UI ───────────────
  const handleEmailSignIn = useCallback(async () => {
    const sdk = sdkRef.current
    if (!sdk || !circleAppId || !email.trim()) return
    setStep('loading'); setLoadMsg('Sending OTP to ' + email + '…'); setError(null)
    try {
      // Always ask Circle for the live device id: a saved one can be stale (cleared
      // browser storage, new browser profile) and Circle then reports it as not found.
      const deviceId = await sdk.getDeviceId()
      setCookie('fairtab_did', deviceId, 30)
      const res = await fetch('/api/wallet/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId, email }),
      })
      const data = await res.json() as {
        deviceToken?: string
        deviceEncryptionKey?: string
        otpToken?: string
        error?: string
      }
      if (data.error) throw new Error(data.error)

      setCookie('fairtab_dt',  data.deviceToken!,           1)
      setCookie('fairtab_dek', data.deviceEncryptionKey!,   1)

      // Update SDK config with new device token + otpToken, then open Circle's OTP UI
      sdk.updateConfigs({
        appSettings: { appId: circleAppId },
        loginConfigs: {
          deviceToken:         data.deviceToken!,
          deviceEncryptionKey: data.deviceEncryptionKey!,
          otpToken:            data.otpToken,
        },
      })
      // verifyOtp opens Circle's hosted UI where user enters the code
      sdk.verifyOtp()
      setLoadMsg('Enter the code from your email…')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setStep('email-input')
    }
  }, [email])

  // ── Not configured ────────────────────────────────────────────────────────
  if (!circleConfigured) {
    return (
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
        className="rounded-2xl p-5 flex flex-col gap-3"
        style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
        <div className="flex items-center gap-2">
          <AlertTriangle className="size-4 shrink-0" style={{ color: 'var(--warning)' }} />
          <p className="font-semibold text-sm" style={{ color: 'var(--ink)' }}>Circle Wallet not configured</p>
        </div>
        <p className="text-xs leading-relaxed" style={{ color: 'var(--muted)' }}>
          Add <code className="font-mono" style={{ color: 'var(--accent)' }}>VITE_CIRCLE_APP_ID</code> to your{' '}
          <code className="font-mono" style={{ color: 'var(--accent)' }}>.env</code>.
        </p>
      </motion.div>
    )
  }

  // ── Loading ───────────────────────────────────────────────────────────────
  if (step === 'loading') {
    return (
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}
        className="flex flex-col items-center gap-3 py-8">
        <Loader2 className="size-8 animate-spin" style={{ color: 'var(--accent)' }} />
        <p className="text-sm font-semibold text-center px-4" style={{ color: 'var(--ink)' }}>{loadMsg}</p>
      </motion.div>
    )
  }

  // ── Done ──────────────────────────────────────────────────────────────────
  if (step === 'done' && session) {
    return (
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
        className="rounded-2xl p-4 flex items-center gap-3"
        style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
        <div className="size-10 rounded-full flex items-center justify-center shrink-0 text-base font-bold"
          style={{ background: 'var(--accent-fill)', color: '#fff' }}>
          {session.username.charAt(0).toUpperCase()}
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-sm truncate" style={{ color: 'var(--ink)' }}>{session.username}</p>
          <p className="text-xs font-mono truncate mt-0.5" style={{ color: 'var(--muted)' }}>
            {session.address.slice(0, 6)}…{session.address.slice(-4)}
          </p>
        </div>
        <span className="flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-bold shrink-0"
          style={{ background: 'var(--success-bg)', color: 'var(--success)' }}>
          <ShieldCheck className="size-3" /> Circle
        </span>
        <button onClick={onSignOut}
          className="text-xs px-3 py-1.5 rounded-xl font-semibold transition-all hover:opacity-80"
          style={{ background: 'rgba(240,98,146,0.08)', color: 'var(--danger)', border: '1px solid rgba(240,98,146,0.15)' }}>
          Sign out
        </button>
      </motion.div>
    )
  }

  // ── Email input ────────────────────────────────────────────────────────────
  if (step === 'email-input') {
    return (
      <motion.div initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }}
        className="flex flex-col gap-3">
        {error && (
          <div className="rounded-xl p-3 flex items-start gap-2"
            style={{ background: 'rgba(240,98,146,0.06)', border: '1px solid rgba(240,98,146,0.18)' }}>
            <AlertTriangle className="size-3.5 shrink-0 mt-0.5" style={{ color: 'var(--danger)' }} />
            <p className="text-xs" style={{ color: 'var(--danger)' }}>{error}</p>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold" style={{ color: 'var(--ink-2)' }}>Email address</label>
          <input
            type="email" value={email} onChange={e => setEmail(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') void handleEmailSignIn() }}
            placeholder="you@example.com" autoFocus
            className="rounded-xl px-4 py-3 text-base sm:text-sm outline-none"
            style={{ background: 'var(--surface-muted)', border: '1px solid var(--border)', color: 'var(--ink)' }}
          />
        </div>
        <button onClick={() => { void handleEmailSignIn() }} disabled={!email.trim()}
          className="w-full flex items-center justify-center gap-2 rounded-2xl py-3.5 text-sm font-bold transition-all hover:scale-[1.01] disabled:opacity-40"
          style={{ background: 'var(--accent-fill)', color: '#fff' }}>
          <Mail className="size-4" />
          Send code
        </button>
        <button onClick={() => { setStep('choose'); setError(null) }}
          className="text-xs text-center" style={{ color: 'var(--muted)' }}>
          ← Back
        </button>
      </motion.div>
    )
  }

  // ── Choose method ──────────────────────────────────────────────────────────
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
      className="flex flex-col gap-3">
      {error && (
        <div className="rounded-xl p-3 flex items-start gap-2"
          style={{ background: 'rgba(240,98,146,0.06)', border: '1px solid rgba(240,98,146,0.18)' }}>
          <AlertTriangle className="size-3.5 shrink-0 mt-0.5" style={{ color: 'var(--danger)' }} />
          <p className="text-xs" style={{ color: 'var(--danger)' }}>{error}</p>
        </div>
      )}
      {diag && (
        <div className="rounded-xl p-3 flex flex-col gap-2" style={{ background: 'var(--surface-muted)', border: '1px solid var(--border)' }}>
          <pre className="mono text-[11px] whitespace-pre-wrap break-all" style={{ color: 'var(--ink-2)' }}>{diag}</pre>
          <button type="button" onClick={() => { void navigator.clipboard?.writeText(diag) }}
            className="self-start text-[11px] font-semibold rounded-lg px-2.5 py-1"
            style={{ background: 'var(--surface-strong)', color: 'var(--ink-2)', border: '1px solid var(--border)' }}>
            Copy details
          </button>
        </div>
      )}

      {googleClientId && (
        <button onClick={() => { void handleGoogleSignIn() }}
          className="w-full flex items-center justify-center gap-3 rounded-2xl px-5 py-4 text-sm font-semibold transition-all hover:scale-[1.01] active:scale-[0.98]"
          style={{ background: '#fff', border: '1.5px solid #dadce0', color: '#3c4043', boxShadow: '0 1px 6px rgba(0,0,0,0.10)' }}>
          <GoogleIcon size={20} />
          Continue with Google
        </button>
      )}

      {EMAIL_SIGN_IN_ENABLED && (
        <button onClick={() => { setStep('email-input'); setError(null) }}
          className="w-full flex items-center justify-center gap-3 rounded-2xl px-5 py-4 text-sm font-semibold transition-all hover:scale-[1.01] active:scale-[0.98]"
          style={{ background: 'var(--surface)', border: '1.5px solid var(--border)', color: 'var(--ink)' }}>
          <Mail className="size-5" style={{ color: 'var(--accent)' }} />
          Continue with Email
        </button>
      )}

      <p className="text-xs text-center" style={{ color: 'var(--subtle)' }}>
        A Circle wallet is created automatically — no seed phrase needed.
      </p>
    </motion.div>
  )
}

// ── Badge shown in navbar / account tab when connected ─────────────────────────
export function GoogleIdentityBadge({ session, onSignOut }: { session: AccountSession; onSignOut: () => void }) {
  return (
    <div className="rounded-2xl p-4 flex items-center gap-3"
      style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
      <div className="size-10 rounded-full flex items-center justify-center shrink-0 text-base font-bold"
        style={{ background: 'var(--accent-fill)', color: '#fff' }}>
        {session.username.charAt(0).toUpperCase()}
      </div>
      <div className="flex-1 min-w-0">
        <p className="font-semibold text-sm truncate" style={{ color: 'var(--ink)' }}>{session.username}</p>
        {session.email && <p className="text-xs truncate mt-0.5" style={{ color: 'var(--muted)' }}>{session.email}</p>}
      </div>
      <span className="flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-bold shrink-0"
        style={{ background: 'var(--success-bg)', color: 'var(--success)' }}>
        <ShieldCheck className="size-3" /> Circle
      </span>
      <button onClick={onSignOut}
        className="text-xs px-3 py-1.5 rounded-xl font-semibold transition-all hover:opacity-80"
        style={{ background: 'rgba(240,98,146,0.08)', color: 'var(--danger)', border: '1px solid rgba(240,98,146,0.15)' }}>
        Sign out
      </button>
    </div>
  )
}
