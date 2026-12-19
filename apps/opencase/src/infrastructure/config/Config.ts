export interface AppConfig {
  httpPort: number
  caseDataDir: string

  /**
   * Public base URL of this deployment (scheme + host [+ port]), no trailing slash.
   * Used as Better Auth baseURL and to derive the CASE resource audience.
   */
  publicBaseUrl: string

  /**
   * Better Auth secret (≥32 characters). Falls back to ADMIN_PASSWORD-derived value in non-prod.
   */
  authSecret: string

  /**
   * SQLite file for Better Auth (users, sessions, orgs, OAuth clients, SSO providers).
   */
  authDatabasePath: string

  /**
   * Absolute resource identifier used as JWT `aud` for the CASE API (RFC 8707).
   * Defaults to `${publicBaseUrl}/ims/case`.
   */
  authCaseResource: string

  /**
   * Issuer URL embedded in access tokens — `${publicBaseUrl}/api/auth`.
   */
  oidcIssuerUrl: string

  /**
   * Optional internal URL for fetching JWKS (same-process default is public issuer + /jwks).
   */
  oidcJwksFetchUrl?: string

  /** Trusted browser origins for Better Auth CORS / CSRF (CSV). */
  authTrustedOrigins: string[]

  // Optional bootstrap for initial system admin
  authBootstrapSystemAdmin: boolean
  authSystemAdminEmail: string
  authSystemAdminPassword: string

  // SMTP for password-reset emails
  smtpHost?: string
  smtpPort?: string
  smtpFrom?: string

  /** Default tenant (organization slug). */
  defaultTenantId: string

  /**
   * @deprecated Unused. Kept briefly for env compatibility.
   */
  ssoOrgClaim: string

  /** CGE OAuth token endpoint (client_credentials). */
  cgeTokenUrl: string
  /** CGE coalition API base URL (e.g. https://cge.example.com). */
  cgeApiBaseUrl: string
  /**
   * Encryption key for per-tenant CGE client secrets at rest.
   * Required to store credentials (PUT).
   */
  cgeCredentialsEncryptionKey?: string
}

function derivePublicBaseUrl (): string {
  if (process.env.PUBLIC_BASE_URL?.trim()) {
    return process.env.PUBLIC_BASE_URL.trim().replace(/\/$/, '')
  }
  // Legacy compose used OPENCASE_SCHEME + OPENCASE_HOSTNAME + optional port suffix
  const scheme = process.env.OPENCASE_SCHEME ?? 'http'
  const host = process.env.OPENCASE_HOSTNAME ?? 'localhost'
  const portSuffix = process.env.OPENCASE_PORT_SUFFIX ?? ''
  if (host === 'localhost' && !process.env.OPENCASE_HOSTNAME) {
    return `http://localhost:${process.env.PORT ?? 8080}`
  }
  return `${scheme}://${host}${portSuffix}`
}

export function loadConfig (): AppConfig {
  const parseCsv = (value: string | undefined): string[] =>
    (value ?? '')
      .split(',')
      .map(v => v.trim())
      .filter(Boolean)

  const isProduction = (process.env.NODE_ENV ?? '').toLowerCase() === 'production'
  const publicBaseUrl = derivePublicBaseUrl()
  const adminPassword = process.env.ADMIN_PASSWORD ?? 'admin'
  const authSecret =
    process.env.BETTER_AUTH_SECRET ??
    process.env.AUTH_SECRET ??
    (isProduction ? '' : `dev-only-${adminPassword}-opencase-auth-secret-32c`)

  if (!authSecret || authSecret.length < 32) {
    throw new Error('BETTER_AUTH_SECRET (or AUTH_SECRET) must be set to at least 32 characters')
  }

  const authCaseResource =
    process.env.AUTH_CASE_RESOURCE?.trim() || `${publicBaseUrl}/ims/case`

  const trusted = parseCsv(process.env.AUTH_TRUSTED_ORIGINS)
  if (trusted.length === 0) {
    trusted.push(publicBaseUrl)
    if (!isProduction) {
      trusted.push('http://localhost:5173', 'http://localhost:3000', publicBaseUrl)
    }
  }

  return {
    httpPort: Number(process.env.PORT ?? 8080),
    caseDataDir: process.env.CASE_DATA_DIR ?? 'data',
    publicBaseUrl,
    authSecret,
    authDatabasePath: process.env.AUTH_DATABASE_PATH ?? 'data/auth.sqlite',
    authCaseResource,
    oidcIssuerUrl: process.env.OIDC_ISSUER_URL ?? `${publicBaseUrl}/api/auth`,
    oidcJwksFetchUrl: process.env.OIDC_JWKS_FETCH_URL,
    authTrustedOrigins: [...new Set(trusted)],

    authBootstrapSystemAdmin: (process.env.AUTH_BOOTSTRAP_SYSTEM_ADMIN ?? (isProduction ? 'false' : 'true')) === 'true',
    // Must be a dotted-domain address — HTML type=email and Better Auth reject `@local`.
    authSystemAdminEmail: process.env.AUTH_SYSTEM_ADMIN_EMAIL ?? process.env.KEYCLOAK_SYSTEM_ADMIN_EMAIL ?? 'system-admin@example.com',
    authSystemAdminPassword: process.env.AUTH_SYSTEM_ADMIN_PASSWORD ?? process.env.KEYCLOAK_SYSTEM_ADMIN_PASSWORD ?? adminPassword,

    smtpHost: process.env.SMTP_HOST ?? (isProduction ? undefined : 'mailpit'),
    smtpPort: process.env.SMTP_PORT ?? '1025',
    smtpFrom: process.env.SMTP_FROM ?? 'noreply@opencase.local',

    defaultTenantId: process.env.DEFAULT_TENANT_ID?.trim() || 'system',

    ssoOrgClaim: process.env.SSO_ORG_CLAIM ?? 'org_id',

    cgeTokenUrl: process.env.CGE_TOKEN_URL ?? '',
    cgeApiBaseUrl: process.env.CGE_API_BASE_URL ?? '',
    cgeCredentialsEncryptionKey: process.env.CGE_CREDENTIALS_ENCRYPTION_KEY,
  }
}
