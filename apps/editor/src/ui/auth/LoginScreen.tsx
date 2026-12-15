import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '@/app/providers/AuthProvider'
import { getAppConfig } from '@/app/config'
import { Button } from '@/ui/shared/components/ui/button'
import { Input } from '@/ui/shared/components/ui/input'
import { Label } from '@/ui/shared/components/ui/label'
import {
  clearAuthErrorFromLocation,
  formatSsoCallbackError,
  readAuthErrorFromLocation,
} from '@/ui/auth/ssoCallbackErrors'

type SsoLoginOption = {
  providerId: string
  protocol: 'oidc' | 'saml' | 'unknown'
  domain: string | null
}

/** Read `providerId` from the hash query (`#/login?providerId=…`) or the search string. */
function readProviderIdFromLocation (): string | null {
  const hash = globalThis.location?.hash ?? ''
  const hashQueryIndex = hash.indexOf('?')
  if (hashQueryIndex >= 0) {
    const params = new URLSearchParams(hash.slice(hashQueryIndex + 1))
    const fromHash = params.get('providerId')?.trim()
    if (fromHash) return fromHash
  }
  const search = globalThis.location?.search ?? ''
  if (search) {
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
    const fromSearch = params.get('providerId')?.trim()
    if (fromSearch) return fromSearch
  }
  return null
}

function displayNameForProvider (provider: SsoLoginOption): string {
  const id = provider.providerId
  if (!id) return 'SSO'
  return id.charAt(0).toUpperCase() + id.slice(1)
}

export default function LoginScreen () {
  const { status, error, signIn, signInSso } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  // Initialize from ?error=… before effects so we do not auto-restart SSO.
  const [signInError, setSignInError] = useState<string | null>(() => {
    const msg = formatSsoCallbackError(readAuthErrorFromLocation())
    if (msg) clearAuthErrorFromLocation()
    return msg
  })
  const [ssoStarted, setSsoStarted] = useState(false)
  const [ssoProviders, setSsoProviders] = useState<SsoLoginOption[]>([])
  const [ssoLoading, setSsoLoading] = useState(true)

  useEffect(() => {
    const { opencaseBaseUrl, defaultTenantId } = getAppConfig()
    const base = opencaseBaseUrl.replace(/\/+$/, '')
    const url = `${base}/management/tenants/${encodeURIComponent(defaultTenantId)}/sso/login-options`
    let cancelled = false
    setSsoLoading(true)
    void fetch(url, { credentials: 'include' })
      .then(async (res) => {
        if (!res.ok) return { providers: [] as SsoLoginOption[] }
        return await res.json() as { providers?: SsoLoginOption[] }
      })
      .then((body) => {
        if (cancelled) return
        setSsoProviders(Array.isArray(body.providers) ? body.providers : [])
      })
      .catch(() => {
        if (!cancelled) setSsoProviders([])
      })
      .finally(() => {
        if (!cancelled) setSsoLoading(false)
      })
    return () => { cancelled = true }
  }, [])

  const startSso = useCallback((providerId: string) => {
    setSignInError(null)
    setSsoStarted(true)
    void signInSso(providerId).catch((err: unknown) => {
      console.error('[LoginScreen] SSO sign-in failed:', err)
      setSignInError(err instanceof Error ? err.message : String(err))
      setSsoStarted(false)
    })
  }, [signInSso])

  useEffect(() => {
    // Do not auto-start SSO when returning from a failed callback (?error=…).
    if (signInError) return
    const providerId = readProviderIdFromLocation()
    if (!providerId || ssoStarted) return
    startSso(providerId)
  }, [startSso, ssoStarted, signInError])

  const handleSubmit = useCallback((e: React.FormEvent) => {
    e.preventDefault()
    setSignInError(null)
    const trimmed = email.trim()
    if (!trimmed || !password) {
      setSignInError('Email and password are required.')
      return
    }
    void signIn(trimmed, password).catch((err: unknown) => {
      console.error('[LoginScreen] sign-in failed:', err)
      setSignInError(err instanceof Error ? err.message : String(err))
    })
  }, [email, password, signIn])

  const busy = status === 'loading' || ssoStarted

  return (
    <div className="min-h-screen w-full bg-slate-50">
      <div className="mx-auto flex w-full max-w-md flex-col px-5 py-14">
        <div className="rounded-3xl border border-black/10 bg-white p-6 shadow-sm">
          <div className="text-lg font-semibold text-slate-900">Welcome to OpenCASE</div>
          <div className="mt-1 text-sm text-slate-600">Sign in with your email and password.</div>
          {signInError ? <div className="mt-3 text-sm text-red-700">{signInError}</div> : null}
          {status === 'error' && error ? <div className="mt-3 text-sm text-red-700">{error}</div> : null}

          <form className="mt-5 space-y-4" onSubmit={handleSubmit}>
            <div className="grid gap-2">
              <Label htmlFor="login_email">Email</Label>
              <Input
                id="login_email"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={busy}
                placeholder="system-admin@example.com"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="login_password">Password</Label>
              <Input
                id="login_password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={busy}
              />
            </div>
            <Button className="w-full" type="submit" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>

          {!ssoLoading && ssoProviders.length > 0 ? (
            <div className="mt-6">
              <div className="relative mb-4">
                <div className="absolute inset-0 flex items-center" aria-hidden>
                  <div className="w-full border-t border-black/10" />
                </div>
                <div className="relative flex justify-center text-xs uppercase tracking-wide">
                  <span className="bg-white px-2 text-slate-500">Or</span>
                </div>
              </div>
              <div className="space-y-2">
                {ssoProviders.map((provider) => (
                  <Button
                    key={provider.providerId}
                    type="button"
                    variant="outline"
                    className="w-full"
                    disabled={busy}
                    onClick={() => startSso(provider.providerId)}
                  >
                    {busy ? 'Redirecting…' : `Sign in with ${displayNameForProvider(provider)}`}
                  </Button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
