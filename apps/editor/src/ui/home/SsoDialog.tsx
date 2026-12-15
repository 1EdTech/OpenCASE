import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/ui/shared/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/ui/shared/components/ui/dialog'
import { Input } from '@/ui/shared/components/ui/input'
import { Label } from '@/ui/shared/components/ui/label'
import { TrashIcon, PlusIcon, ClipboardDocumentIcon, CheckIcon } from '@heroicons/react/24/outline'
import type { CaseApiClient, SsoProviderSummary } from '@/infrastructure/caseApi/CaseApiClient'
import { formatApiErrorMessage } from '@/infrastructure/caseApi/http'

function CopyButton ({ text }: Readonly<{ text: string }>) {
  const [copied, setCopied] = useState(false)
  const copy = useCallback(() => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }, [text])

  return (
    <button
      type="button"
      onClick={copy}
      className="ml-1 inline-flex shrink-0 items-center rounded p-1 text-gray-400 hover:text-gray-600"
      title="Copy to clipboard"
    >
      {copied
        ? <CheckIcon className="h-4 w-4 text-green-500" />
        : <ClipboardDocumentIcon className="h-4 w-4" />}
    </button>
  )
}

const emptyForm = {
  providerId: '',
  issuer: '',
  domain: '',
  clientId: '',
  clientSecret: '',
  authorizationEndpoint: '',
  tokenEndpoint: '',
  jwksEndpoint: '',
  userInfoEndpoint: '',
}

export default function SsoDialog ({
  open,
  onClose,
  api,
  tenantId,
}: Readonly<{
  open: boolean
  onClose: () => void
  api: CaseApiClient
  tenantId: string
}>) {
  const [providers, setProviders] = useState<SsoProviderSummary[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [creating, setCreating] = useState(false)
  const [createdRedirect, setCreatedRedirect] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<SsoProviderSummary | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)

  const loadProviders = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const result = await api.listSsoProviders({ tenantId })
      setProviders(result)
    } catch (e: unknown) {
      setError(formatApiErrorMessage(e, 'Failed to load SSO providers'))
    } finally {
      setLoading(false)
    }
  }, [api, tenantId])

  useEffect(() => {
    if (open) void loadProviders()
  }, [open, loadProviders])

  const canCreate = Boolean(
    form.providerId.trim() &&
    form.issuer.trim() &&
    form.domain.trim() &&
    form.clientId.trim() &&
    form.clientSecret,
  )

  const handleCreate = useCallback(async () => {
    const providerId = form.providerId.trim()
    const issuer = form.issuer.trim()
    const domain = form.domain.trim()
    const clientId = form.clientId.trim()
    const clientSecret = form.clientSecret
    if (!providerId || !issuer || !domain || !clientId || !clientSecret) {
      setError('Provider ID, email domain, issuer, client ID, and client secret are required.')
      return
    }
    setCreating(true)
    setError(null)
    setSuccess(null)
    try {
      const result = await api.createSsoOidcProvider({
        tenantId,
        providerId,
        issuer,
        domain,
        clientId,
        clientSecret,
        authorizationEndpoint: form.authorizationEndpoint.trim() || undefined,
        tokenEndpoint: form.tokenEndpoint.trim() || undefined,
        jwksEndpoint: form.jwksEndpoint.trim() || undefined,
        userInfoEndpoint: form.userInfoEndpoint.trim() || undefined,
      })
      setForm(emptyForm)
      setShowAdvanced(false)
      setCreatedRedirect(result.redirectURI)
      setSuccess(`SSO provider “${result.providerId}” registered.`)
      void loadProviders()
    } catch (e: unknown) {
      setError(formatApiErrorMessage(e, 'Failed to register SSO provider'))
    } finally {
      setCreating(false)
    }
  }, [api, tenantId, form, loadProviders])

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return
    setDeleting(true)
    setError(null)
    setSuccess(null)
    try {
      await api.deleteSsoProvider({ tenantId, providerId: deleteTarget.providerId })
      setSuccess(`Removed SSO provider “${deleteTarget.providerId}”.`)
      setDeleteTarget(null)
      void loadProviders()
    } catch (e: unknown) {
      setError(formatApiErrorMessage(e, 'Failed to delete SSO provider'))
    } finally {
      setDeleting(false)
    }
  }, [api, tenantId, deleteTarget, loadProviders])

  const handleClose = useCallback(() => {
    setDeleteTarget(null)
    setCreatedRedirect(null)
    setForm(emptyForm)
    setShowAdvanced(false)
    setError(null)
    setSuccess(null)
    onClose()
  }, [onClose])

  const setField = (key: keyof typeof emptyForm) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((prev) => ({ ...prev, [key]: e.target.value }))
  }

  return (
    <>
      <Dialog open={open && !deleteTarget} onOpenChange={(v) => { if (!v) handleClose() }}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>SSO providers</DialogTitle>
            <DialogDescription>
              Connect an upstream OIDC IdP (Auth0, Entra, Okta, …) for tenant{' '}
              <code className="rounded bg-slate-100 px-1 text-xs text-slate-700">{tenantId}</code>.
              Users then see <strong>Sign in with …</strong> on the login screen.
            </DialogDescription>
          </DialogHeader>

          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              {error}
            </div>
          )}
          {success && (
            <div className="rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">
              {success}
            </div>
          )}

          {createdRedirect && (
            <div className="rounded-lg border border-green-200 bg-green-50 p-4">
              <p className="mb-2 text-sm font-medium text-green-800">
                Register this redirect URI at the upstream IdP:
              </p>
              <div className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1.5 font-mono text-xs text-gray-800">
                <span className="flex-1 select-all break-all">{createdRedirect}</span>
                <CopyButton text={createdRedirect} />
              </div>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => setCreatedRedirect(null)}>
                Dismiss
              </Button>
            </div>
          )}

          <section className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Connected providers
            </h3>
            <div className="max-h-40 space-y-2 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2">
              {loading && providers.length === 0 && (
                <p className="py-4 text-center text-sm text-slate-400">Loading…</p>
              )}
              {!loading && providers.length === 0 && (
                <p className="py-4 text-center text-sm text-slate-400">
                  None yet — add an OIDC provider below.
                </p>
              )}
              {providers.map((p) => (
                <div
                  key={p.providerId}
                  className="flex items-center justify-between gap-3 rounded-md border border-slate-100 bg-slate-50 px-3 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-800">{p.providerId}</p>
                    <p className="mt-0.5 truncate text-xs text-slate-500">
                      {[p.protocol, p.domain ? `emails @${p.domain}` : null, p.issuer].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <button
                    type="button"
                    title="Delete SSO provider"
                    onClick={() => setDeleteTarget(p)}
                    className="shrink-0 rounded p-1 text-slate-400 transition-colors hover:text-red-500"
                  >
                    <TrashIcon className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-800">Add OIDC provider</h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Domain is the email domain this IdP covers (not the tenant id).
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="sso_provider_id" className="text-xs font-medium text-slate-600">
                  Provider ID
                </Label>
                <Input
                  id="sso_provider_id"
                  value={form.providerId}
                  onChange={setField('providerId')}
                  placeholder="auth0"
                  className="text-sm"
                  autoComplete="off"
                />
                <p className="text-[11px] text-slate-400">
                  Short id used in login buttons and <code className="text-[10px]">#/login?providerId=…</code>
                </p>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="sso_domain" className="text-xs font-medium text-slate-600">
                  Email domain
                </Label>
                <Input
                  id="sso_domain"
                  value={form.domain}
                  onChange={setField('domain')}
                  placeholder="example.org"
                  className="text-sm"
                  autoComplete="off"
                />
                <p className="text-[11px] text-slate-400">
                  e.g. <code className="text-[10px]">1edtech.org</code> — emails this IdP is trusted for
                </p>
              </div>
              <div className="grid gap-1.5 sm:col-span-2">
                <Label htmlFor="sso_issuer" className="text-xs font-medium text-slate-600">
                  Issuer URL
                </Label>
                <Input
                  id="sso_issuer"
                  value={form.issuer}
                  onChange={setField('issuer')}
                  placeholder="https://your-tenant.auth0.com/"
                  className="font-mono text-sm"
                  autoComplete="off"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="sso_client_id" className="text-xs font-medium text-slate-600">
                  Client ID
                </Label>
                <Input
                  id="sso_client_id"
                  value={form.clientId}
                  onChange={setField('clientId')}
                  className="font-mono text-sm"
                  autoComplete="off"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="sso_client_secret" className="text-xs font-medium text-slate-600">
                  Client secret
                </Label>
                <Input
                  id="sso_client_secret"
                  type="password"
                  value={form.clientSecret}
                  onChange={setField('clientSecret')}
                  className="font-mono text-sm"
                  autoComplete="new-password"
                />
              </div>
            </div>

            <div className="border-t border-slate-200 pt-3">
              <button
                type="button"
                className="block text-left text-xs font-medium text-slate-600 underline-offset-2 hover:text-slate-800 hover:underline"
                onClick={() => setShowAdvanced((v) => !v)}
              >
                {showAdvanced ? 'Hide optional endpoints' : 'Show optional endpoints'}
              </button>

              {showAdvanced ? (
                <div className="mt-3 grid gap-3">
                  <div className="grid gap-1.5">
                    <Label htmlFor="sso_auth_ep" className="text-xs font-medium text-slate-600">
                      Authorization endpoint
                    </Label>
                    <Input
                      id="sso_auth_ep"
                      value={form.authorizationEndpoint}
                      onChange={setField('authorizationEndpoint')}
                      className="font-mono text-sm"
                      autoComplete="off"
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="sso_token_ep" className="text-xs font-medium text-slate-600">
                      Token endpoint
                    </Label>
                    <Input
                      id="sso_token_ep"
                      value={form.tokenEndpoint}
                      onChange={setField('tokenEndpoint')}
                      className="font-mono text-sm"
                      autoComplete="off"
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="sso_jwks_ep" className="text-xs font-medium text-slate-600">
                      JWKS endpoint
                    </Label>
                    <Input
                      id="sso_jwks_ep"
                      value={form.jwksEndpoint}
                      onChange={setField('jwksEndpoint')}
                      className="font-mono text-sm"
                      autoComplete="off"
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="sso_userinfo_ep" className="text-xs font-medium text-slate-600">
                      UserInfo endpoint
                    </Label>
                    <Input
                      id="sso_userinfo_ep"
                      value={form.userInfoEndpoint}
                      onChange={setField('userInfoEndpoint')}
                      className="font-mono text-sm"
                      autoComplete="off"
                    />
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Prefer filling these for Auth0. If omitted, OpenCASE runs OIDC discovery and temporarily trusts the issuer origin.
                  </p>
                </div>
              ) : null}
            </div>

            <div className="flex justify-end border-t border-slate-200 pt-3">
              <Button
                type="button"
                disabled={creating || !canCreate}
                onClick={() => void handleCreate()}
              >
                <PlusIcon className="h-4 w-4" aria-hidden />
                {creating ? 'Adding…' : 'Add provider'}
              </Button>
            </div>
          </section>

          <DialogFooter>
            <Button variant="secondary" onClick={handleClose}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(deleteTarget)} onOpenChange={(v) => { if (!v) setDeleteTarget(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete SSO provider</DialogTitle>
            <DialogDescription>
              Remove{' '}
              <span className="font-medium text-slate-800">{deleteTarget?.providerId}</span>
              ? Existing sessions started through this provider are not revoked automatically.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setDeleteTarget(null)} disabled={deleting}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => void handleDelete()} disabled={deleting}>
              {deleting ? 'Deleting…' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
