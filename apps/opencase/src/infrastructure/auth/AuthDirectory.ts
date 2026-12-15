import { randomBytes } from 'node:crypto'
import type { AuthInstance } from './createAuth.js'
import { roleFromOrgMemberRole } from './createAuth.js'
import { originFromIssuerUrl, trustSsoIssuerOrigin } from './ssoTrustedOrigins.js'
import {
  isMemberRole,
  scopesForMemberRole,
  toStoredOrgMemberRole,
  type MemberRole,
} from '../../domain/user/memberRoles.js'
import { logger } from '../logging/Logger.js'

export interface AuthDirectoryConfig {
  caseResource: string
  defaultTenantId: string
  bootstrapSystemAdmin: boolean
  systemAdminEmail: string
  systemAdminPassword: string
}

export interface DirectoryMember {
  userId: string
  email: string | null
  username: string | null
  role: MemberRole | null
  scopes: string[]
}

export interface DirectoryApiKey {
  id: string
  clientId: string
  description: string
}

export interface SsoConnectionSummary {
  providerId: string
  issuer: string | null
  domain: string | null
  organizationId: string | null
  protocol: 'oidc' | 'saml' | 'unknown'
}

/**
 * Application-facing auth directory: tenants (organizations), members, API keys, SSO.
 * Replaces Keycloak Admin API usage.
 */
export class AuthDirectory {
  private bootstrapped = false

  constructor (
    private readonly auth: AuthInstance,
    private readonly cfg: AuthDirectoryConfig,
  ) {}

  getAuth (): AuthInstance {
    return this.auth
  }

  /** True after migrations (and optional system-admin seed) finish. */
  isBootstrapped (): boolean {
    return this.bootstrapped
  }

  async resolveMemberRole (userId: string, organizationId: string): Promise<MemberRole | null> {
    const ctx = await this.auth.$context
    const member = await ctx.adapter.findOne<{ role?: string }>({
      model: 'member',
      where: [
        { field: 'userId', value: userId },
        { field: 'organizationId', value: organizationId },
      ],
    })
    return roleFromOrgMemberRole(member?.role)
  }

  async findOrganizationBySlug (slug: string): Promise<{ id: string, slug: string, name: string } | null> {
    const ctx = await this.auth.$context
    const org = await ctx.adapter.findOne<{ id: string, slug: string, name: string }>({
      model: 'organization',
      where: [{ field: 'slug', value: slug }],
    })
    return org ?? null
  }

  async requireOrganizationBySlug (tenantId: string): Promise<{ id: string, slug: string, name: string }> {
    const org = await this.findOrganizationBySlug(tenantId)
    if (!org) throw new Error(`Tenant '${tenantId}' not found`)
    return org
  }

  async bootstrap (): Promise<void> {
    if (this.bootstrapped) return

    // Ensure SQLite schema exists (users, sessions, organizations, oauth clients, SSO).
    const { getMigrations } = await import('better-auth/db/migration')
    const { runMigrations } = await getMigrations(this.auth.options)
    await runMigrations()
    logger.info('Auth database migrations applied')

    if (!this.cfg.bootstrapSystemAdmin) {
      this.bootstrapped = true
      return
    }

    const email = this.cfg.systemAdminEmail
    const password = this.cfg.systemAdminPassword
    const tenantId = this.cfg.defaultTenantId || 'system'

    let user = await this.findUserByEmail(email)
    if (!user) {
      user = await this.createUser({ email, password, name: 'System Admin' })
      logger.info({ email }, 'Created system admin user')
    } else {
      await this.setUserPassword(user.id, password)
    }

    let org = await this.findOrganizationBySlug(tenantId)
    if (!org) {
      org = await this.createOrganization({ slug: tenantId, name: 'System', userId: user.id })
      logger.info({ tenantId }, 'Created system organization')
    }

    await this.setMemberRole(user.id, org.id, 'system-admin')

    // Keep registered IdP issuers on the live context snapshot so SSO sign-in
    // discovery works after restart (auth.api / shared context path).
    await this.syncTrustedSsoIssuerOrigins()

    this.bootstrapped = true
    logger.info({ email, tenantId }, 'Bootstrapped system admin')
  }

  /** Push registered SSO issuer origins onto Better Auth's trustedOrigins array. */
  async syncTrustedSsoIssuerOrigins (): Promise<void> {
    const ctx = await this.auth.$context
    for (const origin of await this.listRegisteredSsoIssuerOrigins()) {
      if (!ctx.trustedOrigins.includes(origin)) ctx.trustedOrigins.push(origin)
    }
  }

  async provisionTenant (tenantId: string): Promise<{ adminEmail: string, adminPassword: string }> {
    const adminEmail = `admin@${tenantId}.example.com`
    const adminPassword = randomBytes(18).toString('base64url')

    let user = await this.findUserByEmail(adminEmail)
    if (!user) {
      user = await this.createUser({ email: adminEmail, password: adminPassword, name: `${tenantId} Admin` })
    } else {
      await this.setUserPassword(user.id, adminPassword)
    }

    let org = await this.findOrganizationBySlug(tenantId)
    if (!org) {
      org = await this.createOrganization({ slug: tenantId, name: tenantId, userId: user.id })
    }

    await this.setMemberRole(user.id, org.id, 'admin')
    logger.info({ tenantId, adminEmail }, 'Provisioned tenant organization and admin')
    return { adminEmail, adminPassword }
  }

  async listMembers (tenantId: string): Promise<DirectoryMember[]> {
    const org = await this.requireOrganizationBySlug(tenantId)
    const ctx = await this.auth.$context
    const members = await ctx.adapter.findMany<{ userId: string, role?: string }>({
      model: 'member',
      where: [{ field: 'organizationId', value: org.id }],
    })
    const users = await ctx.adapter.findMany<{ id: string, email?: string, name?: string }>({
      model: 'user',
    })
    const userById = new Map(users.map(u => [u.id, u]))
    const memberByUser = new Map(members.map(m => [m.userId, m]))

    // List users who are members of this org (not every user in the system).
    return members.map(m => {
      const u = userById.get(m.userId)
      const role = roleFromOrgMemberRole(m.role)
      return {
        userId: m.userId,
        email: u?.email ?? null,
        username: u?.name ?? u?.email ?? null,
        role,
        scopes: role ? scopesForMemberRole(role) : [],
      }
    }).concat(
      // Also surface users with no membership yet? Prefer only org members.
      // Keep empty for clarity; create/ensure-self adds membership.
      []
    ).filter((m, i, arr) => arr.findIndex(x => x.userId === m.userId) === i)
      .map(m => {
        // Ensure memberByUser referenced to avoid unused lint in some configs
        void memberByUser
        return m
      })
  }

  async ensureMember (
    tenantId: string,
    email: string,
    role: MemberRole,
  ): Promise<{ userId: string, created: boolean, temporaryPassword: string | null }> {
    if (!isMemberRole(role)) throw new Error('Invalid role')
    const org = await this.requireOrganizationBySlug(tenantId)
    let user = await this.findUserByEmail(email)
    let created = false
    let temporaryPassword: string | null = null
    if (!user) {
      temporaryPassword = randomBytes(12).toString('base64url')
      user = await this.createUser({ email, password: temporaryPassword, name: email })
      created = true
    }
    await this.setMemberRole(user.id, org.id, role)
    return { userId: user.id, created, temporaryPassword }
  }

  async updateMemberRole (tenantId: string, userId: string, role: MemberRole | null): Promise<void> {
    const org = await this.requireOrganizationBySlug(tenantId)
    if (role === null) {
      await this.removeMember(userId, org.id)
      return
    }
    if (!isMemberRole(role)) throw new Error('Invalid role')
    await this.setMemberRole(userId, org.id, role)
  }

  async getMemberRole (tenantId: string, userId: string): Promise<MemberRole | null> {
    const org = await this.requireOrganizationBySlug(tenantId)
    return await this.resolveMemberRole(userId, org.id)
  }

  async deleteUser (userId: string): Promise<boolean> {
    const ctx = await this.auth.$context
    const existing = await ctx.adapter.findOne({ model: 'user', where: [{ field: 'id', value: userId }] })
    if (!existing) return false
    // Remove memberships first
    const members = await ctx.adapter.findMany<{ id: string }>({
      model: 'member',
      where: [{ field: 'userId', value: userId }],
    })
    for (const m of members) {
      await ctx.adapter.delete({ model: 'member', where: [{ field: 'id', value: m.id }] })
    }
    await ctx.adapter.delete({ model: 'user', where: [{ field: 'id', value: userId }] })
    return true
  }

  async ensureSelfAuthor (tenantId: string, userId: string): Promise<{ assigned: boolean, role: MemberRole }> {
    const org = await this.requireOrganizationBySlug(tenantId)
    const current = await this.resolveMemberRole(userId, org.id)
    if (current) return { assigned: false, role: current }
    await this.setMemberRole(userId, org.id, 'author')
    return { assigned: true, role: 'author' }
  }

  // ── API keys (OAuth confidential clients) ──────────────────────

  async listApiKeys (tenantId: string): Promise<DirectoryApiKey[]> {
    const ctx = await this.auth.$context
    const clients = await ctx.adapter.findMany<{
      id: string
      clientId: string
      name?: string
      metadata?: string | Record<string, unknown>
    }>({
      model: 'oauthClient',
    })
    const out: DirectoryApiKey[] = []
    for (const c of clients) {
      const meta = this.parseMetadata(c.metadata)
      if (meta?.tenantId === tenantId && meta?.kind === 'api-key') {
        out.push({
          id: c.id,
          clientId: c.clientId,
          description: c.name ?? '',
        })
      }
    }
    return out
  }

  async createApiKey (tenantId: string, description: string): Promise<{ id: string, clientId: string, clientSecret: string, description: string }> {
    // Ensure tenant exists
    await this.requireOrganizationBySlug(tenantId)
    const shortId = randomBytes(6).toString('hex')
    const clientId = `${tenantId}-api-${shortId}`

    const created = await this.auth.api.adminCreateOAuthClient({
      body: {
        client_name: description || clientId,
        grant_types: ['client_credentials'],
        token_endpoint_auth_method: 'client_secret_basic',
        client_credentials_scopes: ['case.read'],
        resources: [this.cfg.caseResource],
        metadata: { tenantId, kind: 'api-key' },
        skip_consent: true,
      },
    })

    // Prefer our deterministic client id when the API returns a generated one —
    // update the stored clientId if the plugin minted a random id.
    const ctx = await this.auth.$context
    const storedId = (created as any)?.client_id as string | undefined
    const secret = (created as any)?.client_secret as string
    const dbId = await this.findOauthClientDbId(storedId ?? clientId)

    if (storedId && storedId !== clientId && dbId) {
      await ctx.adapter.update({
        model: 'oauthClient',
        where: [{ field: 'id', value: dbId }],
        update: {
          clientId,
          name: description || clientId,
          metadata: JSON.stringify({ tenantId, kind: 'api-key' }),
        },
      })
    } else if (dbId) {
      await ctx.adapter.update({
        model: 'oauthClient',
        where: [{ field: 'id', value: dbId }],
        update: {
          name: description || clientId,
          metadata: JSON.stringify({ tenantId, kind: 'api-key' }),
        },
      })
    }

    return {
      id: dbId ?? storedId ?? clientId,
      clientId: storedId && !dbId ? storedId : clientId,
      clientSecret: secret,
      description: description || clientId,
    }
  }

  async deleteApiKey (tenantId: string, keyId: string): Promise<boolean> {
    const ctx = await this.auth.$context
    const client = await ctx.adapter.findOne<{
      id: string
      metadata?: string | Record<string, unknown>
    }>({
      model: 'oauthClient',
      where: [{ field: 'id', value: keyId }],
    })
    if (!client) return false
    const meta = this.parseMetadata(client.metadata)
    if (meta?.tenantId !== tenantId) throw new Error('API key does not belong to this tenant')
    await ctx.adapter.delete({ model: 'oauthClient', where: [{ field: 'id', value: keyId }] })
    return true
  }

  // ── SSO ────────────────────────────────────────────────────────

  async listRegisteredSsoIssuerOrigins (): Promise<string[]> {
    const ctx = await this.auth.$context
    const providers = await ctx.adapter.findMany<{ issuer?: string }>({
      model: 'ssoProvider',
    })
    const origins: string[] = []
    for (const p of providers ?? []) {
      if (!p?.issuer) continue
      try { origins.push(new URL(p.issuer).origin) } catch { /* ignore */ }
    }
    return origins
  }

  async listSsoProviders (tenantId: string): Promise<SsoConnectionSummary[]> {
    const org = await this.requireOrganizationBySlug(tenantId)
    return await this.listSsoProvidersForOrg(org.id)
  }

  /**
   * Public login-screen listing: providerId + protocol + domain only (no secrets).
   */
  async listSsoLoginOptions (tenantId: string): Promise<Array<{
    providerId: string
    protocol: 'oidc' | 'saml' | 'unknown'
    domain: string | null
  }>> {
    const providers = await this.listSsoProviders(tenantId)
    return providers.map(p => ({
      providerId: p.providerId,
      protocol: p.protocol,
      domain: p.domain,
    }))
  }

  private async listSsoProvidersForOrg (organizationId: string): Promise<SsoConnectionSummary[]> {
    const ctx = await this.auth.$context
    const providers = await ctx.adapter.findMany<{
      providerId: string
      issuer?: string
      domain?: string
      organizationId?: string
      oidcConfig?: string
      samlConfig?: string
    }>({
      model: 'ssoProvider',
    })
    return (providers ?? [])
      .filter(p => p.organizationId === organizationId)
      .map(p => ({
        providerId: p.providerId,
        issuer: p.issuer ?? null,
        domain: p.domain ?? null,
        organizationId: p.organizationId ?? null,
        protocol: p.samlConfig ? 'saml' as const : p.oidcConfig ? 'oidc' as const : 'unknown' as const,
      }))
  }

  async registerOidcProvider (opts: {
    tenantId: string
    providerId: string
    issuer: string
    domain: string
    clientId: string
    clientSecret: string
    /** Prefer explicit endpoints so new issuers do not require trustedOrigins redeploy. */
    authorizationEndpoint?: string
    tokenEndpoint?: string
    jwksEndpoint?: string
    userInfoEndpoint?: string
    headers: HeadersInit
  }): Promise<{ providerId: string, redirectURI: string }> {
    const org = await this.requireOrganizationBySlug(opts.tenantId)
    // Better Auth refuses OIDC discovery unless the issuer origin is in
    // trustedOrigins. Direct auth.api.* calls use the context snapshot (not the
    // async trustedOrigins callback), so mutate the live array as well as the
    // pending set used by HTTP handlers.
    const releaseTrust = trustSsoIssuerOrigin(opts.issuer)
    try {
      const ctx = await this.auth.$context
      const issuerOrigin = originFromIssuerUrl(opts.issuer)
      if (issuerOrigin && !ctx.trustedOrigins.includes(issuerOrigin)) {
        ctx.trustedOrigins.push(issuerOrigin)
      }

      const hasExplicitEndpoints = Boolean(opts.authorizationEndpoint && opts.tokenEndpoint)
      const result = await this.auth.api.registerSSOProvider({
        body: {
          providerId: opts.providerId,
          issuer: opts.issuer,
          domain: opts.domain,
          organizationId: org.id,
          oidcConfig: {
            clientId: opts.clientId,
            clientSecret: opts.clientSecret,
            ...(hasExplicitEndpoints
              ? {
                  authorizationEndpoint: opts.authorizationEndpoint,
                  tokenEndpoint: opts.tokenEndpoint,
                  jwksEndpoint: opts.jwksEndpoint,
                  userInfoEndpoint: opts.userInfoEndpoint,
                  skipDiscovery: true,
                }
              : {}),
          },
        },
        headers: opts.headers as Headers,
      })
      // Keep issuer trusted for subsequent sign-in discovery after this request.
      await this.syncTrustedSsoIssuerOrigins()
      return {
        providerId: (result as any)?.providerId ?? opts.providerId,
        redirectURI: (result as any)?.redirectURI ?? `${ctx.options.baseURL}/api/auth/sso/callback/${opts.providerId}`,
      }
    } finally {
      releaseTrust()
    }
  }

  async deleteSsoProvider (tenantId: string, providerId: string, headers: HeadersInit): Promise<void> {
    const org = await this.requireOrganizationBySlug(tenantId)
    const ctx = await this.auth.$context
    const provider = await ctx.adapter.findOne<{ providerId: string, organizationId?: string }>({
      model: 'ssoProvider',
      where: [{ field: 'providerId', value: providerId }],
    })
    if (!provider || provider.organizationId !== org.id) {
      throw new Error('SSO provider not found for this tenant')
    }
    await this.auth.api.deleteSSOProvider({
      body: { providerId },
      headers: headers as Headers,
    })
  }

  // ── Session → synthetic JWT-like user for middleware ───────────

  async sessionToAuthUser (headers: Headers): Promise<{
    sub: string
    tenantId: string
    scope: string
    email?: string
    name?: string
  } | null> {
    const session = await this.auth.api.getSession({ headers })
    if (!session?.user) return null
    const activeOrgId = (session.session as { activeOrganizationId?: string } | null)?.activeOrganizationId
    // First login: session cookie exists but active org / membership may not yet.
    // Still identify the user so ensure-self can assign the default role.
    if (!activeOrgId) {
      return {
        sub: session.user.id,
        tenantId: this.cfg.defaultTenantId,
        scope: '',
        email: session.user.email,
        name: session.user.name,
      }
    }
    const ctx = await this.auth.$context
    const org = await ctx.adapter.findOne<{ id: string, slug: string }>({
      model: 'organization',
      where: [{ field: 'id', value: activeOrgId }],
    })
    if (!org) return null
    const role = await this.resolveMemberRole(session.user.id, org.id)
    if (!role) {
      return {
        sub: session.user.id,
        tenantId: org.slug,
        scope: '',
        email: session.user.email,
        name: session.user.name,
      }
    }
    const scopes = scopesForMemberRole(role)
    return {
      sub: session.user.id,
      tenantId: org.slug,
      scope: [...scopes, role].join(' '),
      email: session.user.email,
      name: session.user.name,
    }
  }

  async setActiveOrganizationForUser (userId: string, tenantId: string): Promise<void> {
    const org = await this.requireOrganizationBySlug(tenantId)
    const ctx = await this.auth.$context
    const sessions = await ctx.adapter.findMany<{ id: string }>({
      model: 'session',
      where: [{ field: 'userId', value: userId }],
    })
    for (const s of sessions) {
      await ctx.adapter.update({
        model: 'session',
        where: [{ field: 'id', value: s.id }],
        update: { activeOrganizationId: org.id },
      })
    }
  }

  // ── Internals ──────────────────────────────────────────────────

  private async findUserByEmail (email: string): Promise<{ id: string, email: string } | null> {
    const ctx = await this.auth.$context
    const user = await ctx.adapter.findOne<{ id: string, email: string }>({
      model: 'user',
      where: [{ field: 'email', value: email.toLowerCase() }],
    })
    return user ?? null
  }

  private async createUser (opts: { email: string, password: string, name: string }): Promise<{ id: string, email: string }> {
    const ctx = await this.auth.$context
    const email = opts.email.toLowerCase()
    const userId = randomBytes(16).toString('hex')
    const created = await ctx.adapter.create({
      forceAllowId: true,
      model: 'user',
      data: {
        id: userId,
        email,
        name: opts.name,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    }) as { id?: string } | null
    const id = created?.id ?? userId
    const hash = await ctx.password.hash(opts.password)
    await ctx.adapter.create({
      forceAllowId: true,
      model: 'account',
      data: {
        id: randomBytes(16).toString('hex'),
        userId: id,
        accountId: id,
        providerId: 'credential',
        password: hash,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    })
    return { id, email }
  }

  private async setUserPassword (userId: string, password: string): Promise<void> {
    const ctx = await this.auth.$context
    const hash = await ctx.password.hash(password)
    const account = await ctx.adapter.findOne<{ id: string }>({
      model: 'account',
      where: [
        { field: 'userId', value: userId },
        { field: 'providerId', value: 'credential' },
      ],
    })
    if (account) {
      await ctx.adapter.update({
        model: 'account',
        where: [{ field: 'id', value: account.id }],
        update: { password: hash },
      })
    } else {
      await ctx.adapter.create({
      forceAllowId: true,
        model: 'account',
        data: {
          id: randomBytes(16).toString('hex'),
          userId,
          accountId: userId,
          providerId: 'credential',
          password: hash,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      })
    }
  }

  private async createOrganization (opts: { slug: string, name: string, userId: string }): Promise<{ id: string, slug: string, name: string }> {
    const ctx = await this.auth.$context
    const id = randomBytes(16).toString('hex')
    await ctx.adapter.create({
      forceAllowId: true,
      model: 'organization',
      data: {
        id,
        name: opts.name,
        slug: opts.slug,
        createdAt: new Date(),
      },
    })
    await ctx.adapter.create({
      forceAllowId: true,
      model: 'member',
      data: {
        id: randomBytes(16).toString('hex'),
        organizationId: id,
        userId: opts.userId,
        role: 'admin',
        createdAt: new Date(),
      },
    })
    return { id, slug: opts.slug, name: opts.name }
  }

  private async setMemberRole (userId: string, organizationId: string, role: MemberRole): Promise<void> {
    const ctx = await this.auth.$context
    const storedRole = toStoredOrgMemberRole(role)
    const existing = await ctx.adapter.findOne<{ id: string }>({
      model: 'member',
      where: [
        { field: 'userId', value: userId },
        { field: 'organizationId', value: organizationId },
      ],
    })
    if (existing) {
      await ctx.adapter.update({
        model: 'member',
        where: [{ field: 'id', value: existing.id }],
        update: { role: storedRole },
      })
    } else {
      await ctx.adapter.create({
        forceAllowId: true,
        model: 'member',
        data: {
          id: randomBytes(16).toString('hex'),
          organizationId,
          userId,
          role: storedRole,
          createdAt: new Date(),
        },
      })
    }
  }

  private async removeMember (userId: string, organizationId: string): Promise<void> {
    const ctx = await this.auth.$context
    const existing = await ctx.adapter.findOne<{ id: string }>({
      model: 'member',
      where: [
        { field: 'userId', value: userId },
        { field: 'organizationId', value: organizationId },
      ],
    })
    if (existing) {
      await ctx.adapter.delete({ model: 'member', where: [{ field: 'id', value: existing.id }] })
    }
  }

  private parseMetadata (raw: string | Record<string, unknown> | undefined): Record<string, unknown> | null {
    if (!raw) return null
    if (typeof raw === 'object') return raw
    try { return JSON.parse(raw) as Record<string, unknown> } catch { return null }
  }

  private async findOauthClientDbId (clientId: string): Promise<string | null> {
    const ctx = await this.auth.$context
    const row = await ctx.adapter.findOne<{ id: string }>({
      model: 'oauthClient',
      where: [{ field: 'clientId', value: clientId }],
    })
    return row?.id ?? null
  }
}
