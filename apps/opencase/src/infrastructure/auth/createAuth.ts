import { betterAuth } from 'better-auth'
import { jwt, organization, bearer } from 'better-auth/plugins'
import { oauthProvider } from '@better-auth/oauth-provider'
import { sso } from '@better-auth/sso'
import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { accessControl, organizationRoles } from './accessControl.js'
import { scopesForMemberRole, type MemberRole, parseStoredOrgMemberRole } from '../../domain/user/memberRoles.js'
import { listPendingSsoTrustedOrigins } from './ssoTrustedOrigins.js'
import { logger } from '../logging/Logger.js'

export interface CreateAuthOptions {
  /** Public base URL of this OpenCASE deployment (no trailing slash). */
  baseURL: string
  /** Better Auth signing / encryption secret (≥32 chars). */
  secret: string
  /** SQLite path for auth data. */
  databasePath: string
  /** Absolute resource identifier used as JWT `aud` for the CASE API. */
  caseResource: string
  /** Trusted browser origins (Editor, public URL). */
  trustedOrigins: string[]
  /** Optional SMTP for password-reset emails. */
  sendResetPassword?: (args: { to: string, url: string }) => Promise<void>
  /** Resolve a user's membership role in an organization (tenant). */
  resolveMemberRole: (userId: string, organizationId: string) => Promise<MemberRole | null>
  /**
   * Optional extra trusted origins (e.g. issuers of registered SSO providers).
   * Must not call auth.$context — that deadlocks during Better Auth init.
   */
  extraTrustedOrigins?: () => Promise<string[]> | string[]
}

export type AuthInstance = ReturnType<typeof createAuth>

export function createAuth (opts: CreateAuthOptions) {
  mkdirSync(dirname(opts.databasePath), { recursive: true })
  const db = new Database(opts.databasePath)

  const auth = betterAuth({
    baseURL: opts.baseURL,
    basePath: '/api/auth',
    secret: opts.secret,
    database: db,
    trustedOrigins: async (request) => {
      const origins = new Set(opts.trustedOrigins)
      // Issuers mid-registration (not yet in SQLite) + already-registered IdPs.
      for (const o of listPendingSsoTrustedOrigins()) origins.add(o)
      if (opts.extraTrustedOrigins) {
        try {
          for (const o of await opts.extraTrustedOrigins()) origins.add(o)
        } catch {
          // Provider lookup may fail before migrations.
        }
      }
      if (request) {
        const origin = request.headers.get('origin')
        if (origin) origins.add(origin)
      }
      return [...origins]
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      sendResetPassword: opts.sendResetPassword
        ? async ({ user, url }) => {
          await opts.sendResetPassword!({ to: user.email, url })
        }
        : undefined,
    },
    session: {
      storeSessionInDatabase: true,
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
    },
    account: {
      accountLinking: {
        enabled: true,
        // Local password users (and bootstrap admin) are emailVerified=true;
        // still allow linking when a prior JIT user was created unverified.
        requireLocalEmailVerified: false,
      },
    },
    disabledPaths: ['/token'],
    plugins: [
      bearer(),
      jwt({
        disableSettingJwtHeader: true,
        // OidcJwtVerifier checks access tokens with RS256 only; the plugin's default is EdDSA.
        jwks: { keyPairConfig: { alg: 'RS256' } },
        jwt: {
          issuer: `${opts.baseURL}/api/auth`,
          expirationTime: '1h',
        },
      }),
      organization({
        ac: accessControl,
        roles: organizationRoles,
        allowUserToCreateOrganization: false,
        creatorRole: 'admin',
      }),
      oauthProvider({
        loginPage: '/sign-in',
        consentPage: '/consent',
        scopes: ['openid', 'profile', 'email', 'offline_access', 'case.read', 'case.write', 'case.owner', 'case.admin'],
        resources: [
          {
            identifier: opts.caseResource,
            name: 'OpenCASE API',
            allowedScopes: ['openid', 'profile', 'email', 'offline_access', 'case.read', 'case.write', 'case.owner', 'case.admin'],
          },
        ],
        /**
         * Required to set `client_credentials_scopes` on managed clients.
         * Better Auth rejects configure-client-credentials-scopes when this hook is absent.
         * Management routes already gate on case.owner / case.admin; mirror that here.
         */
        clientPrivileges: async ({ session, user }) => {
          const orgId = (session as { activeOrganizationId?: string } | null | undefined)
            ?.activeOrganizationId
          if (!user?.id || !orgId) return false
          const role = await opts.resolveMemberRole(user.id, orgId)
          return role === 'admin' || role === 'system-admin'
        },
        customAccessTokenClaims: async ({ user, scopes, referenceId, metadata }) => {
          const claims: Record<string, unknown> = {}
          // client_credentials: metadata is the OAuth client's stored metadata
          // (we persist { tenantId, kind: 'api-key' } on API-key clients).
          const metaTenant = typeof metadata?.tenantId === 'string' ? metadata.tenantId : undefined
          let tenantId = metaTenant
          let role: MemberRole | null = null

          if (user?.id && referenceId) {
            role = await opts.resolveMemberRole(user.id, referenceId)
            // referenceId is the organization id; AuthDirectory stores slug=tenantId
            const ctx = await auth.$context
            const org = await ctx.adapter.findOne<{ slug?: string }>({
              model: 'organization',
              where: [{ field: 'id', value: referenceId }],
            })
            tenantId = org?.slug ?? tenantId
          }

          if (!tenantId && metaTenant) tenantId = metaTenant
          if (tenantId) claims.tenantId = tenantId

          const scopeSet = new Set<string>(Array.isArray(scopes) ? scopes.map(String) : [])
          if (role) {
            for (const s of scopesForMemberRole(role)) scopeSet.add(s)
            scopeSet.add(role)
          }
          // Machine clients: scopes already granted via client_credentials_scopes
          if (scopeSet.size > 0) {
            claims.scope = [...scopeSet].join(' ')
          }

          return claims
        },
        clientReference: ({ session }) =>
          (session as { activeOrganizationId?: string } | null)?.activeOrganizationId ?? undefined,
      }),
      sso({
        // Domain verification is off so Auth0 / campus IdPs work without DNS TXT.
        // Without a verified domain, Better Auth will not email-link SSO to an
        // existing user unless resolveUser (or trustEmailVerified) allows it —
        // which is exactly the recreate-provider / password-user case.
        domainVerification: { enabled: false },
        // Tenant admins register IdPs; trust the IdP email_verified claim for linking.
        trustEmailVerified: true,
        providersLimit: async () => 50,
        /**
         * When the IdP email already belongs to a local user (password bootstrap
         * or a previous SSO providerId), explicitly link instead of failing with
         * `error=account not linked`.
         */
        resolveUser: async (input, { database }) => {
          const emailRaw = input.providerUser?.email
          const email = typeof emailRaw === 'string' ? emailRaw.toLowerCase().trim() : ''
          if (!email) return { action: 'continue' }

          const existing = await database.findOne<{ id: string }>({
            model: 'user',
            where: [{ field: 'email', value: email }],
          })
          if (existing?.id) {
            return { action: 'link', userId: existing.id, profile: 'preserve' }
          }
          return { action: 'continue' }
        },
        // Admins of an organization may register/update providers for that org.
        // Cross-tenant mutations are blocked in AuthDirectory / SSO controllers.
      }),
    ],
  })

  logger.info({ databasePath: opts.databasePath, caseResource: opts.caseResource }, 'Better Auth configured')
  return auth
}

export function roleFromOrgMemberRole (role: string | null | undefined): MemberRole | null {
  return parseStoredOrgMemberRole(role)
}
