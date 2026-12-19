/**
 * Better Auth requires OIDC discovery URLs to match `trustedOrigins` before
 * it will fetch them. Registered IdP issuers are added via AuthDirectory's
 * extraTrustedOrigins callback — but a *new* registration has a chicken-and-egg
 * problem (issuer is not stored yet). Hold pending origins here for the duration
 * of registerSSOProvider / discovery.
 */

const pending = new Set<string>()

export function originFromIssuerUrl (issuer: string): string | null {
  try {
    return new URL(issuer).origin
  } catch {
    return null
  }
}

/** Trust an issuer origin until the returned disposer runs. */
export function trustSsoIssuerOrigin (issuer: string): () => void {
  const origin = originFromIssuerUrl(issuer)
  if (!origin) return () => undefined
  pending.add(origin)
  return () => {
    pending.delete(origin)
  }
}

export function listPendingSsoTrustedOrigins (): string[] {
  return [...pending]
}
