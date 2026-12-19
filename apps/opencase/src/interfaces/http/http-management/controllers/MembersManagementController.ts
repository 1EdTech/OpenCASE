/* eslint-disable @typescript-eslint/explicit-function-return-type */
import type { Request, Response, RequestHandler } from 'express'
import type { AuthDirectory } from '../../../../infrastructure/auth/AuthDirectory.js'
import { requireMatchingTenant } from '../../middleware/tenantAccess.js'
import { userHasScope } from '../../middleware/scope.js'
import { getParam } from '../../utils/expressParams.js'
import {
  isMemberRole,
  scopesForMemberRole,
  type MemberRole,
} from '../../../../domain/user/memberRoles.js'
import { logger } from '../../../../infrastructure/logging/Logger.js'

/**
 * Tenant member management via Better Auth organizations.
 * Organization slug = OpenCASE tenantId. Membership role = viewer|author|admin|system-admin.
 */
export class MembersManagementController {
  constructor (
    private readonly directory: AuthDirectory,
    private readonly cfg: {
      /** The OpenCASE tenant; ensure-self only assigns the default role here. */
      defaultTenantId: string
    },
  ) {}

  private refuseSystemAdminChange (req: Request, res: Response, ...roles: Array<MemberRole | null>): boolean {
    if (!roles.includes('system-admin') || userHasScope((req as any).user, 'case.admin')) return false
    res.status(403).json({ error: 'Forbidden', message: 'Only a System Admin can grant, change, or delete System Admin' })
    return true
  }

  list: RequestHandler = async (req: Request, res: Response) => {
    try {
      const tenantId = requireMatchingTenant(req, res)
      if (!tenantId) return

      const members = await this.directory.listMembers(tenantId)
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

      const { userId, created, temporaryPassword } = await this.directory.ensureMember(tenantId, email, role)

      return res.status(201).json({
        userId,
        email,
        role,
        scopes: scopesForMemberRole(role),
        temporaryPassword,
        mustChangePassword: temporaryPassword !== null,
        created,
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

      const role = req.body?.role as MemberRole | null
      if (role !== null && !isMemberRole(role)) {
        return res.status(400).json({ error: 'role must be one of: viewer, author, admin, system-admin, or null' })
      }

      const current = await this.directory.getMemberRole(tenantId, userId)
      if (this.refuseSystemAdminChange(req, res, role, current)) return

      await this.directory.updateMemberRole(tenantId, userId, role)

      return res.status(200).json({
        userId,
        role,
        scopes: role ? scopesForMemberRole(role) : [],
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

      if (this.refuseSystemAdminChange(req, res, await this.directory.getMemberRole(tenantId, userId))) return

      // Remove membership for this tenant; if they have no other memberships, delete the user.
      await this.directory.updateMemberRole(tenantId, userId, null)
      // Full user delete (matches previous Keycloak behaviour of deleting the realm user)
      const deleted = await this.directory.deleteUser(userId)
      if (!deleted) {
        // Membership cleared even if user row already gone
        return res.status(200).json({ status: 'deleted', userId })
      }

      return res.status(200).json({ status: 'deleted', userId })
    } catch (error: any) {
      logger.error({ error: error?.message }, 'Failed to delete member')
      return res.status(400).json({ error: error?.message || 'Failed to delete member' })
    }
  }

  /**
   * First login: assign the default author role when the user has no membership yet.
   * Session-authenticated Editor users (no azp) and JWT users with a `sub` are both allowed.
   * API-key tokens are rejected (they have case.read scope but no interactive sub membership intent —
   * detected via missing email/name and only case.read without member role labels).
   */
  ensureSelf: RequestHandler = async (req: Request, res: Response) => {
    try {
      const tenantId = requireMatchingTenant(req, res)
      if (!tenantId) return

      if (tenantId !== this.cfg.defaultTenantId) {
        return res.status(403).json({
          error: 'Forbidden',
          message: `ensure-self only assigns roles in tenant '${this.cfg.defaultTenantId}'`,
        })
      }

      const user = (req as any).user as Record<string, unknown> | undefined
      const sub = typeof user?.sub === 'string' ? user.sub : undefined
      if (!sub) return res.status(401).json({ error: 'Unauthorized - missing sub' })

      // Reject machine tokens: client_credentials tokens typically lack email and carry only case.read
      const scope = typeof user?.scope === 'string' ? user.scope : ''
      const isMachine =
        !user?.email &&
        !user?.name &&
        scope.split(/\s+/).filter(Boolean).every(s => s.startsWith('case.')) &&
        !['viewer', 'author', 'admin', 'system-admin'].some(r => scope.includes(r))
      if (isMachine) {
        return res.status(403).json({
          error: 'Forbidden',
          message: 'ensure-self requires an interactive user session or user access token',
        })
      }

      const result = await this.directory.ensureSelfAuthor(tenantId, sub)
      if (!result.assigned) {
        return res.status(200).json({
          status: 'unchanged',
          userId: sub,
          role: result.role,
          scopes: scopesForMemberRole(result.role),
        })
      }

      // Set active organization so subsequent session requests carry tenant context
      await this.directory.setActiveOrganizationForUser(sub, tenantId).catch(() => undefined)

      logger.info({ tenantId, userId: sub }, 'ensure-self assigned default author role')

      return res.status(200).json({
        status: 'assigned',
        userId: sub,
        role: result.role,
        scopes: scopesForMemberRole(result.role),
        note: 'Refresh the session or access token to pick up the new scopes',
      })
    } catch (error: any) {
      logger.error({ error: error?.message }, 'Failed ensure-self membership')
      return res.status(400).json({ error: error?.message || 'Failed to ensure membership' })
    }
  }
}
