import { createAccessControl } from 'better-auth/plugins/access'
import { defaultStatements } from 'better-auth/plugins/organization/access'

/**
 * OpenCASE organization permissions.
 * `case` actions map onto the JWT `scope` claim (case.read / case.write / …).
 */
export const accessControl = createAccessControl({
  ...defaultStatements,
  case: ['read', 'write', 'owner', 'admin'],
} as const)

export const viewerRole = accessControl.newRole({
  organization: [],
  member: [],
  invitation: [],
  team: [],
  ac: ['read'],
  case: ['read'],
})

export const authorRole = accessControl.newRole({
  organization: [],
  member: [],
  invitation: [],
  team: [],
  ac: ['read'],
  case: ['read', 'write'],
})

export const adminRole = accessControl.newRole({
  organization: ['update'],
  member: ['create', 'update', 'delete'],
  invitation: ['create', 'cancel'],
  team: ['create', 'update', 'delete'],
  ac: ['create', 'read', 'update', 'delete'],
  case: ['read', 'write', 'owner'],
})

export const systemAdminRole = accessControl.newRole({
  organization: ['update', 'delete'],
  member: ['create', 'update', 'delete'],
  invitation: ['create', 'cancel'],
  team: ['create', 'update', 'delete'],
  ac: ['create', 'read', 'update', 'delete'],
  case: ['read', 'write', 'owner', 'admin'],
})

export const organizationRoles = {
  viewer: viewerRole,
  author: authorRole,
  admin: adminRole,
  'system-admin': systemAdminRole,
} as const
