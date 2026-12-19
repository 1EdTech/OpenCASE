import jwt, { type JwtPayload } from 'jsonwebtoken'
import crypto from 'node:crypto'

export interface OidcJwtVerifierConfig {
  /** Issuer claim expected on access tokens (Better Auth baseURL + basePath). */
  issuerUrl: string
  /**
   * Expected JWT `aud` — the CASE API resource identifier (RFC 8707).
   * Example: https://opencase.example.com/ims/case
   */
  audience: string
  /**
   * JWKS cache TTL in milliseconds
   */
  jwksCacheTtlMs?: number
  /**
   * Optional internal URL for fetching JWKS (e.g. when running behind a reverse proxy).
   * If not provided, uses OIDC discovery from issuerUrl.
   * Can be a full JWKS URL or a base that ends with `/jwks`.
   */
  jwksFetchUrl?: string
}

type Jwk = {
  kid: string
  kty: string
  alg?: string
  use?: string
  n?: string
  e?: string
}

type Jwks = { keys: Jwk[] }

export class OidcJwtVerifier {
  private readonly jwksCacheTtlMs: number
  private oidcConfigCache?: { jwksUri: string, fetchedAtMs: number }
  private jwksCache?: { keysByKid: Map<string, string>, fetchedAtMs: number }

  constructor (private readonly cfg: OidcJwtVerifierConfig) {
    this.jwksCacheTtlMs = cfg.jwksCacheTtlMs ?? 10 * 60 * 1000
  }

  async verify (token: string): Promise<JwtPayload> {
    const decoded = jwt.decode(token, { complete: true })
    if (!decoded || typeof decoded !== 'object') {
      throw new Error('Invalid token')
    }

    const header = decoded.header as { kid?: string }
    const kid = header.kid
    if (!kid) {
      throw new Error('Missing kid in token header')
    }

    const publicKeyPem = await this.getPublicKeyForKid(kid)

    const payload = jwt.verify(token, publicKeyPem, {
      algorithms: ['RS256'],
      issuer: this.cfg.issuerUrl,
    }) as JwtPayload

    const tenantId = (payload as any).tenantId as string | undefined
    if (!tenantId) {
      throw new Error('Missing tenantId claim')
    }

    const aud = payload.aud
    const expected = this.cfg.audience
    const audOk =
      typeof aud === 'string'
        ? aud === expected
        : Array.isArray(aud)
          ? aud.includes(expected)
          : false

    if (!audOk) {
      throw new Error(`Invalid audience. Expected resource '${expected}'`)
    }

    return payload
  }

  private async getPublicKeyForKid (kid: string): Promise<string> {
    const now = Date.now()

    if (this.jwksCache && (now - this.jwksCache.fetchedAtMs) < this.jwksCacheTtlMs) {
      const key = this.jwksCache.keysByKid.get(kid)
      if (key) return key
    }

    await this.refreshJwks()
    const key = this.jwksCache?.keysByKid.get(kid)
    if (!key) {
      throw new Error(`No matching JWKS key for kid '${kid}'`)
    }
    return key
  }

  private async refreshJwks (): Promise<void> {
    const now = Date.now()
    const jwksUri = await this.getJwksUri()

    const res = await fetch(jwksUri, { method: 'GET', headers: { Accept: 'application/json' } })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new Error(`Failed to fetch JWKS: ${res.status} ${res.statusText}. ${body}`)
    }

    const jwks = (await res.json()) as Jwks
    const keysByKid = new Map<string, string>()

    for (const jwk of jwks.keys ?? []) {
      if (!jwk.kid) continue
      const pem = this.jwkToPem(jwk)
      if (pem) keysByKid.set(jwk.kid, pem)
    }

    this.jwksCache = { keysByKid, fetchedAtMs: now }
  }

  private async getJwksUri (): Promise<string> {
    const now = Date.now()
    if (this.oidcConfigCache && (now - this.oidcConfigCache.fetchedAtMs) < this.jwksCacheTtlMs) {
      return this.oidcConfigCache.jwksUri
    }

    if (this.cfg.jwksFetchUrl) {
      const baseUrl = this.cfg.jwksFetchUrl.endsWith('/')
        ? this.cfg.jwksFetchUrl.slice(0, -1)
        : this.cfg.jwksFetchUrl
      const jwksUri = baseUrl.endsWith('/jwks') || baseUrl.endsWith('/certs')
        ? baseUrl
        : `${baseUrl}/jwks`
      this.oidcConfigCache = { jwksUri, fetchedAtMs: now }
      return jwksUri
    }

    const issuer = this.cfg.issuerUrl.endsWith('/') ? this.cfg.issuerUrl : `${this.cfg.issuerUrl}/`
    const url = new URL('.well-known/openid-configuration', issuer)
    const res = await fetch(url.toString(), { method: 'GET', headers: { Accept: 'application/json' } })
    if (!res.ok) {
      // Better Auth also publishes JWKS at /api/auth/jwks without full OIDC discovery
      const fallback = `${this.cfg.issuerUrl.replace(/\/$/, '')}/jwks`
      this.oidcConfigCache = { jwksUri: fallback, fetchedAtMs: now }
      return fallback
    }

    const cfg = await res.json() as { jwks_uri?: string }
    if (!cfg.jwks_uri) throw new Error('OIDC configuration missing jwks_uri')

    this.oidcConfigCache = { jwksUri: cfg.jwks_uri, fetchedAtMs: now }
    return cfg.jwks_uri
  }

  private jwkToPem (jwk: Jwk): string | null {
    if (jwk.kty !== 'RSA' || !jwk.n || !jwk.e) return null
    try {
      const keyObject = crypto.createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' as any })
      return keyObject.export({ type: 'spki', format: 'pem' }).toString()
    } catch {
      return null
    }
  }
}
