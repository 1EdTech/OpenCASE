/* eslint-disable @typescript-eslint/explicit-function-return-type */
import type { Request, Response, RequestHandler } from 'express'
import { randomBytes } from 'node:crypto'
import type { KeycloakAdminClient } from '../../../../infrastructure/keycloak/KeycloakAdminClient'
import { OidcJwtVerifier } from '../../../../infrastructure/auth/OidcJwtVerifier'
import { requireMatchingTenant } from '../../middleware/tenantAccess'
import { userHasScope } from '../../middleware/scope'
import { getParam } from '../../utils/expressParams'
import {
  isMemberRole,
  keycloakRolesForMemberRole,
  memberRoleFromScopes,
  scopesForMemberRole,
  TENANT_MEMBERSHIP_ROLES,
  type MemberRole
} from '../../../../domain/user/memberRoles'
import { logger } from '../../../../infrastructure/logging/Logger'

/**
 * Tenant member management via Keycloak client roles.
 * Keycloak remains the source of truth for membership.
 *
 * Roles visible in Keycloak Admin Console (Clients → tenant-{id} → Roles):
 *   viewer, author, admin, system-admin  (composites of case.read / case.write / case.owner / case.admin)
 * A user is assigned just one of them.
 */
export class MembersManagementController {
  constructor (
    private readonly admin: KeycloakAdminClient,
    private readonly cfg: {
      clientIdPrefix: string
      /** The OpenCASE tenant; ensure-self only assigns the default role here. */
      defaultTenantId: string
    }
  ) {}

  private async resolveTenantClient (tenantId: string): Promise<{ id: string, clientId: string } | null> {
    const clientId = OidcJwtVerifier.computeTenantClientId(this.cfg.clientIdPrefix, tenantId)
    return await this.admin.findClientByClientIdPublic(clientId)
  }

  private async currentMemberRole (userId: string, clientUuid: string): Promise<MemberRole | null> {
    const current = await this.admin.getUserClientRoleMappings(userId, clientUuid)
    return memberRoleFromScopes(current.map((r: any) => r?.name as string).filter(Boolean))
  }

  /** Only a System Admin can grant System Admin, or change or delete a System Admin. */
  private refuseSystemAdminChange (req: Request, res: Response, ...roles: Array<MemberRole | null>): boolean {
    if (!roles.includes('system-admin') || userHasScope((req as any).user, 'case.admin')) return false
    res.status(403).json({ error: 'Forbidden', message: 'Only a System Admin can grant, change, or delete System Admin' })
    return true
  }

  list: RequestHandler = async (req: Request, res: Response) => {
    try {
      const tenantId = requireMatchingTenant(req, res)
      if (!tenantId) return

      const client = await this.resolveTenantClient(tenantId)
      if (!client) return res.status(404).json({ error: 'Tenant client not found' })

      await this.admin.ensureTenantMemberRoles(client.id)

      // Every realm user is listed, including users without a role yet, so admins can
      // assign roles here instead of in the Keycloak Admin Console.
      const [allUsers, usersWithRoles] = await Promise.all([
        this.admin.listUsers(),
        this.admin.listUsersWithClientRoles(client.id, [...TENANT_MEMBERSHIP_ROLES])
      ])
      const rolesByUserId = new Map(usersWithRoles.map(u => [u.id, u.roles]))
      const members = allUsers.map(u => {
        const role = memberRoleFromScopes(rolesByUserId.get(u.id) ?? [])
        return {
          userId: u.id,
          email: u.email ?? null,
          username: u.username ?? null,
          role,
          scopes: role ? scopesForMemberRole(role) : []
        }
      })

      return res.status(200).json({ members })
    } catch (error: any) {
      logger.error({ error: error?.message }, 'Failed to list members')
      return res.status(400).json({ error: error?.message || 'Failed to list members' })
    }
  }

  create: RequestHandler = async (req: Request, res: Response) => {
    try {
      const tenantId = requireMatchingTenant(req, res)
      if (!tenantId) return

      const email = typeof req.body?.email === 'string' ? req.body.email.trim() : ''
      const role = req.body?.role as MemberRole
      if (!email) return res.status(400).json({ error: 'email is required' })
      if (!isMemberRole(role)) {
        return res.status(400).json({ error: 'role must be one of: viewer, author, admin, system-admin' })
      }
      if (this.refuseSystemAdminChange(req, res, role)) return

      const client = await this.resolveTenantClient(tenantId)
      if (!client) return res.status(404).json({ error: 'Tenant client not found' })

      const { id: userId, created } = await this.admin.ensureUser({
        username: email,
        email,
        enabled: true
      })
      if (!created && this.refuseSystemAdminChange(req, res, await this.currentMemberRole(userId, client.id))) return

      let temporaryPassword: string | null = null
      if (created) {
        temporaryPassword = randomBytes(12).toString('base64url')
        // temporary=true forces UPDATE_PASSWORD on next Keycloak login
        await this.admin.setUserPassword(userId, temporaryPassword, true)
      }

      await this.admin.setMemberRole(userId, client.id, keycloakRolesForMemberRole(role))

      return res.status(201).json({
        userId,
        email,
        role,
        scopes: scopesForMemberRole(role),
        temporaryPassword,
        mustChangePassword: temporaryPassword !== null,
        created
      })
    } catch (error: any) {
      logger.error({ error: error?.message }, 'Failed to create member')
      return res.status(400).json({ error: error?.message || 'Failed to create member' })
    }
  }

  update: RequestHandler = async (req: Request, res: Response) => {
    try {
      const tenantId = requireMatchingTenant(req, res)
      if (!tenantId) return

      const userId = getParam(req, 'userId')
      if (!userId) return res.status(400).json({ error: 'Missing userId' })

      // null removes the user's roles; ensure-self won't give them the default role back.
      const role = req.body?.role as MemberRole | null
      if (role !== null && !isMemberRole(role)) {
        return res.status(400).json({ error: 'role must be one of: viewer, author, admin, system-admin, or null' })
      }

      const client = await this.resolveTenantClient(tenantId)
      if (!client) return res.status(404).json({ error: 'Tenant client not found' })

      const user = await this.admin.getUserById(userId)
      if (!user) return res.status(404).json({ error: 'User not found' })

      if (this.refuseSystemAdminChange(req, res, role, await this.currentMemberRole(userId, client.id))) return

      await this.admin.setMemberRole(userId, client.id, role ? keycloakRolesForMemberRole(role) : [])

      return res.status(200).json({
        userId,
        email: user.email ?? null,
        role,
        scopes: role ? scopesForMemberRole(role) : []
      })
    } catch (error: any) {
      logger.error({ error: error?.message }, 'Failed to update member')
      return res.status(400).json({ error: error?.message || 'Failed to update member' })
    }
  }

  remove: RequestHandler = async (req: Request, res: Response) => {
    try {
      const tenantId = requireMatchingTenant(req, res)
      if (!tenantId) return

      const userId = getParam(req, 'userId')
      if (!userId) return res.status(400).json({ error: 'Missing userId' })

      const sub = (req as any).user?.sub
      if (userId === sub) {
        return res.status(400).json({ error: 'You cannot delete your own account' })
      }

      const client = await this.resolveTenantClient(tenantId)
      if (!client) return res.status(404).json({ error: 'Tenant client not found' })
      if (this.refuseSystemAdminChange(req, res, await this.currentMemberRole(userId, client.id))) return

      // Deletes the Keycloak user. A user who can still sign in through SSO comes back
      // as a new user with the default role; setting the role to null keeps them out.
      const deleted = await this.admin.deleteUser(userId)
      if (!deleted) return res.status(404).json({ error: 'User not found' })

      return res.status(200).json({ status: 'deleted', userId })
    } catch (error: any) {
      logger.error({ error: error?.message }, 'Failed to delete member')
      return res.status(400).json({ error: error?.message || 'Failed to delete member' })
    }
  }

  /**
   * First login: assign the default author role to a user who has no tenant roles
   * and has never had a member role set or removed by OpenCASE.
   */
  ensureSelf: RequestHandler = async (req: Request, res: Response) => {
    try {
      const tenantId = requireMatchingTenant(req, res)
      if (!tenantId) return

      if (tenantId !== this.cfg.defaultTenantId) {
        return res.status(403).json({
          error: 'Forbidden',
          message: `ensure-self only assigns roles in tenant '${this.cfg.defaultTenantId}'`
        })
      }

      const user = (req as any).user as Record<string, unknown> | undefined

      // Only people signing in to the Editor. API-key tokens are issued to their own client,
      // and must not be able to give their service account a member role.
      const editorClientId = OidcJwtVerifier.computeTenantClientId(this.cfg.clientIdPrefix, tenantId)
      if (user?.azp !== editorClientId) {
        return res.status(403).json({
          error: 'Forbidden',
          message: `ensure-self requires a token issued to '${editorClientId}'`
        })
      }

      const sub = typeof user?.sub === 'string' ? user.sub : undefined
      if (!sub) return res.status(401).json({ error: 'Unauthorized - missing sub' })

      const client = await this.resolveTenantClient(tenantId)
      if (!client) return res.status(404).json({ error: 'Tenant client not found' })

      await this.admin.ensureTenantMemberRoles(client.id)

      const existingRole = await this.currentMemberRole(sub, client.id)
      if (existingRole) {
        return res.status(200).json({
          status: 'unchanged',
          userId: sub,
          role: existingRole,
          scopes: scopesForMemberRole(existingRole)
        })
      }

      if (await this.admin.isMemberRoleProvisioned(sub)) {
        return res.status(200).json({ status: 'unchanged', userId: sub, role: null, scopes: [] })
      }

      const role: MemberRole = 'author'
      await this.admin.setMemberRole(sub, client.id, keycloakRolesForMemberRole(role))

      logger.info({ tenantId, userId: sub }, 'ensure-self assigned default author roles')

      return res.status(200).json({
        status: 'assigned',
        userId: sub,
        role,
        scopes: scopesForMemberRole(role),
        note: 'Refresh the access token to pick up the new scopes'
      })
    } catch (error: any) {
      logger.error({ error: error?.message }, 'Failed ensure-self membership')
      return res.status(400).json({ error: error?.message || 'Failed to ensure membership' })
    }
  }
}
