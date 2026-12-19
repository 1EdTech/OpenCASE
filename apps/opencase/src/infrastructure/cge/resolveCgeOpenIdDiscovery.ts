export type CgeOpenIdDiscovery = {
  discoveryUrl: string
  issuer: string
  tokenUrl: string
  apiBaseUrl: string
}

/** Normalize user input to a full OpenID Connect discovery document URL. */
export function normalizeOpenIdDiscoveryUrl (input: string): string {
  const trimmed = input.trim().replace(/\/$/, '')
  if (!trimmed) return ''
  if (trimmed.includes('/.well-known/openid-configuration')) {
    return trimmed
  }
  return `${trimmed}/.well-known/openid-configuration`
}

/**
 * Fetch an OIDC discovery document and derive CGE coalition API + token endpoints.
 * API base is the discovery URL origin (e.g. https://caseglobal-preview.1edtech.org).
 */
export async function resolveCgeOpenIdDiscovery (discoveryInput: string): Promise<CgeOpenIdDiscovery> {
  const discoveryUrl = normalizeOpenIdDiscoveryUrl(discoveryInput)
  if (!discoveryUrl) {
    throw new Error('OpenID discovery URL is required')
  }

  try {
    // Validate shape early; final host may differ after redirects.
    // eslint-disable-next-line no-new
    new URL(discoveryUrl)
  } catch {
    throw new Error('OpenID discovery URL is not a valid URL')
  }

  const res = await fetch(discoveryUrl, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    redirect: 'follow',
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`OpenID discovery failed (${res.status}): ${text.slice(0, 200)}`)
  }

  const doc = await res.json() as { issuer?: string, token_endpoint?: string }
  const tokenUrl = typeof doc.token_endpoint === 'string' ? doc.token_endpoint.trim() : ''
  if (!tokenUrl) {
    throw new Error('OpenID discovery document is missing token_endpoint')
  }

  // Prefer the final URL after redirects (e.g. caseglobal-preview → alpha.demo).
  // Storing the pre-redirect host breaks later API calls: fetch strips Authorization
  // on cross-origin redirects.
  let resolvedDiscoveryUrl = discoveryUrl
  try {
    if (typeof res.url === 'string' && res.url) {
      resolvedDiscoveryUrl = res.url
    }
  } catch {
    // Some test doubles omit Response.url
  }

  let apiOrigin: URL
  try {
    apiOrigin = new URL(resolvedDiscoveryUrl)
  } catch {
    apiOrigin = new URL(discoveryUrl)
  }

  // Prefer issuer origin when present (stable API host); else discovery document origin.
  let apiBaseUrl = `${apiOrigin.protocol}//${apiOrigin.host}`
  if (typeof doc.issuer === 'string' && doc.issuer.trim()) {
    try {
      const issuerUrl = new URL(doc.issuer.trim())
      apiBaseUrl = `${issuerUrl.protocol}//${issuerUrl.host}`
    } catch {
      // keep discovery origin
    }
  }

  return {
    discoveryUrl: resolvedDiscoveryUrl,
    issuer: typeof doc.issuer === 'string' ? doc.issuer.trim() : '',
    tokenUrl,
    apiBaseUrl,
  }
}
