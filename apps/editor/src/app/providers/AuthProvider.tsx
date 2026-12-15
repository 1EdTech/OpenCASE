import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { getAppConfig } from '@/app/config'
import { getAuthClient } from '@/infrastructure/auth/authClient'
import { scopesForRoleLabel } from '@/infrastructure/auth/tokenScopes'

type AuthStatus = 'anonymous' | 'loading' | 'authenticated' | 'error'

export type AuthUser = {
  id: string
  name: string | null
  email: string | null
}

type AuthContextValue = {
  status: AuthStatus
  tenantId: string
  user: AuthUser | null
  userName: string | null
  /** Bearer JWT when available; null when authenticating via session cookies only. */
  accessToken: string | null
  /** Membership scopes for UI gating (from active org role / ensure-self). */
  scopes: string[]
  error: string | null
  /** True when the user has no credential (password) account — SSO-only. */
  isFederated: boolean
  signIn: (_email: string, _password: string) => Promise<void>
  signInSso: (_providerId: string) => Promise<void>
  /** Refresh session after an SSO redirect callback (or no-op if already synced). */
  completeSignIn: (_callbackUrl?: string) => Promise<void>
  signOut: () => Promise<void>
  getAccessToken: () => Promise<string | null>
  /** Re-apply active organization and refresh membership scopes (e.g. after ensure-self). */
  refreshAccessToken: () => Promise<void>
  /**
   * Change password via Better Auth. Null for federated (SSO-only) users.
   */
  changePassword: ((_opts: { currentPassword: string; newPassword: string }) => Promise<void>) | null
}

function pickUserName (user: AuthUser | null): string | null {
  if (!user) return null
  const candidates = [user.name, user.email].filter((v) => typeof v === 'string' && v.trim().length) as string[]
  return candidates[0] ?? null
}

function toAuthUser (raw: { id: string; name?: string | null; email?: string | null } | null | undefined): AuthUser | null {
  if (!raw?.id) return null
  return {
    id: raw.id,
    name: raw.name ?? null,
    email: raw.email ?? null,
  }
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider ({ children }: Readonly<{ children: ReactNode }>) {
  const cfg = getAppConfig()
  const tenantId = cfg.defaultTenantId
  const authClient = useMemo(() => getAuthClient(), [])

  const [status, setStatus] = useState<AuthStatus>('loading')
  const [user, setUser] = useState<AuthUser | null>(null)
  const [scopes, setScopes] = useState<string[]>([])
  const [isFederated, setIsFederated] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Cookie sessions are primary; JWT `/token` is disabled on the API.
  const accessToken: string | null = null

  const applyMembership = useCallback(async () => {
    try {
      await authClient.organization.setActive({ organizationSlug: tenantId })
    } catch (e) {
      // First login: user may not be a member yet — ensure-self will assign and retry.
      console.warn('[Auth] setActive organization deferred:', e)
    }

    try {
      const roleRes = await authClient.organization.getActiveMemberRole()
      const role = (roleRes as { data?: { role?: string } } | null)?.data?.role
        ?? (roleRes as { role?: string } | null)?.role
      if (typeof role === 'string' && role.trim()) {
        setScopes([...scopesForRoleLabel(role), role])
      }
    } catch {
      // No active membership yet.
    }

    try {
      const accountsRes = await authClient.listAccounts()
      const accounts = (accountsRes as { data?: Array<{ providerId?: string }> } | null)?.data
        ?? (Array.isArray(accountsRes) ? accountsRes as Array<{ providerId?: string }> : [])
      const hasCredential = accounts.some((a) => a.providerId === 'credential')
      setIsFederated(!hasCredential && accounts.length > 0)
    } catch {
      setIsFederated(false)
    }
  }, [authClient, tenantId])

  const loadSession = useCallback(async () => {
    setStatus('loading')
    setError(null)
    try {
      const sessionRes = await authClient.getSession()
      const session = (sessionRes as { data?: { user?: { id: string; name?: string | null; email?: string | null } } } | null)?.data
        ?? (sessionRes as { user?: { id: string; name?: string | null; email?: string | null } } | null)
      const nextUser = toAuthUser(session?.user ?? null)
      setUser(nextUser)
      if (!nextUser) {
        setScopes([])
        setIsFederated(false)
        setStatus('anonymous')
        return
      }
      await applyMembership()
      setStatus('authenticated')
    } catch (e: unknown) {
      setUser(null)
      setScopes([])
      setStatus('error')
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [authClient, applyMembership])

  useEffect(() => {
    void loadSession()
  }, [loadSession])

  const signIn = useCallback(async (email: string, password: string) => {
    setStatus('loading')
    setError(null)
    try {
      const result = await authClient.signIn.email({ email, password })
      if ((result as { error?: { message?: string } })?.error) {
        const msg = (result as { error: { message?: string } }).error.message ?? 'Sign-in failed'
        setStatus('anonymous')
        setError(msg)
        throw new Error(msg)
      }
      await loadSession()
    } catch (e) {
      setStatus('anonymous')
      throw e
    }
  }, [authClient, loadSession])

  const signInSso = useCallback(async (providerId: string) => {
    setStatus('loading')
    setError(null)
    const origin = globalThis.location?.origin ?? ''
    const callbackURL = `${origin}/#/auth/callback`
    const errorCallbackURL = `${origin}/#/login`
    try {
      type SsoSignInArgs = {
        providerId: string
        organizationSlug?: string
        callbackURL: string
        errorCallbackURL?: string
      }
      type SsoSignInResult = {
        data?: { url?: string, redirect?: boolean }
        error?: { message?: string }
        url?: string
      }
      type SsoSignInFn = (_args: SsoSignInArgs) => Promise<SsoSignInResult>

      const nested = (authClient as { signIn?: { sso?: SsoSignInFn } }).signIn?.sso
      const topLevel = (authClient as { signInSSO?: SsoSignInFn }).signInSSO
      const signInFn = typeof nested === 'function' ? nested : typeof topLevel === 'function' ? topLevel : null
      if (!signInFn) throw new Error('SSO sign-in is not available on the auth client')

      const result = await signInFn({
        providerId,
        organizationSlug: tenantId,
        callbackURL,
        errorCallbackURL,
      })

      if (result?.error?.message) {
        throw new Error(result.error.message)
      }

      // better-auth redirect plugin usually navigates; force it if the call returned a URL.
      const url = result?.data?.url ?? result?.url
      if (typeof url === 'string' && url.length > 0) {
        globalThis.location.href = url
        return
      }

      throw new Error('SSO provider did not return a redirect URL. Check the provider configuration.')
    } catch (e) {
      setStatus('anonymous')
      setError(e instanceof Error ? e.message : String(e))
      throw e
    }
  }, [authClient, tenantId])

  const completeSignIn = useCallback(async (_callbackUrl?: string) => {
    // Better Auth sets the session cookie during the SSO callback; just reload session.
    await loadSession()
  }, [loadSession])

  const signOut = useCallback(async () => {
    setStatus('loading')
    setError(null)
    try { globalThis.localStorage?.clear() } catch { /* ignore */ }
    try { globalThis.sessionStorage?.clear() } catch { /* ignore */ }
    try {
      await authClient.signOut()
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setUser(null)
      setScopes([])
      setIsFederated(false)
      setStatus('anonymous')
      globalThis.history?.replaceState(null, '', '/#/login')
    }
  }, [authClient])

  const getAccessToken = useCallback(async () => null, [])

  const refreshAccessToken = useCallback(async () => {
    await applyMembership()
    try {
      await authClient.getSession()
    } catch {
      // ignore
    }
  }, [authClient, applyMembership])

  const changePasswordFn = useCallback(async (opts: { currentPassword: string; newPassword: string }) => {
    const result = await authClient.changePassword({
      currentPassword: opts.currentPassword,
      newPassword: opts.newPassword,
      revokeOtherSessions: false,
    })
    if ((result as { error?: { message?: string } })?.error) {
      throw new Error((result as { error: { message?: string } }).error.message ?? 'Password change failed')
    }
  }, [authClient])

  const changePassword = isFederated ? null : changePasswordFn
  const userName = useMemo(() => pickUserName(user), [user])

  const value: AuthContextValue = useMemo(
    () => ({
      status,
      tenantId,
      user,
      userName,
      accessToken,
      scopes,
      error,
      isFederated,
      signIn,
      signInSso,
      completeSignIn,
      signOut,
      getAccessToken,
      refreshAccessToken,
      changePassword,
    }),
    [
      status, tenantId, user, userName, accessToken, scopes, error, isFederated,
      signIn, signInSso, completeSignIn, signOut, getAccessToken, refreshAccessToken, changePassword,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth () {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider')
  return ctx
}
