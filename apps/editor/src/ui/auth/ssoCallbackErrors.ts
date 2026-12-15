/**
 * Better Auth redirects failed SSO callbacks to errorCallbackURL with
 * `?error=…` (often on the document search string even when the hash is `#/login`).
 */
export function readAuthErrorFromLocation (
  loc: Pick<Location, 'search' | 'hash'> = globalThis.location,
): string | null {
  const fromSearch = readErrorParam(loc.search)
  if (fromSearch) return fromSearch
  const hash = loc.hash ?? ''
  const q = hash.indexOf('?')
  if (q >= 0) return readErrorParam(hash.slice(q))
  return null
}

function readErrorParam (raw: string): string | null {
  if (!raw) return null
  const query = raw.startsWith('?') ? raw.slice(1) : raw
  if (!query) return null
  const value = new URLSearchParams(query).get('error')
  return value?.trim() ? value : null
}

/** Human-readable copy for Better Auth / IdP SSO callback error codes. */
export function formatSsoCallbackError (code: string | null | undefined): string | null {
  if (!code) return null
  const normalized = code.replace(/\+/g, ' ').trim().toLowerCase()
  switch (normalized) {
    case 'account not linked':
    case 'account_not_linked':
      return 'This SSO login could not be linked to your existing OpenCASE account. If you already have a password login with the same email, try again after the server update, or sign in with email/password.'
    case 'signup disabled':
    case 'signup_disabled':
      return 'New SSO users are not allowed. Ask an administrator to create your account first.'
    case 'unable to link account':
    case 'unable_to_link_account':
      return 'Unable to link this SSO identity to your account. Try again or contact an administrator.'
    case 'sso_provider_changed':
      return 'The SSO provider was changed during sign-in. Please try again.'
    case 'access_denied':
      return 'Sign-in was cancelled or denied at the identity provider.'
    default:
      return `Sign-in failed: ${code.replace(/\+/g, ' ')}`
  }
}

/** Drop `error` from the document search while keeping the hash route. */
export function clearAuthErrorFromLocation (
  hist: Pick<History, 'replaceState'> = globalThis.history,
  loc: Pick<Location, 'pathname' | 'search' | 'hash'> = globalThis.location,
): void {
  const params = new URLSearchParams(loc.search.startsWith('?') ? loc.search.slice(1) : loc.search)
  if (!params.has('error')) return
  params.delete('error')
  params.delete('error_description')
  const nextSearch = params.toString()
  const url = `${loc.pathname}${nextSearch ? `?${nextSearch}` : ''}${loc.hash || ''}`
  hist.replaceState(null, '', url)
}
