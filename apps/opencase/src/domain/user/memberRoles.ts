export type MemberRole = 'viewer' | 'author' | 'admin' | 'system-admin'

/** JWT / scope roles used by OpenCASE middleware. */
export const TENANT_CASE_ROLES = ['case.read', 'case.write', 'case.owner', 'case.admin'] as const

/**
 * Human-readable organization roles shown in the Members UI.
 * Each maps to case.* scopes embedded in the access token.
 */
export const TENANT_MEMBER_ROLES = ['viewer', 'author', 'admin', 'system-admin'] as const

/** All membership-related role/scope names. */
export const TENANT_MEMBERSHIP_ROLES = [
  ...TENANT_CASE_ROLES,
  ...TENANT_MEMBER_ROLES
] as const

export function scopesForMemberRole (role: MemberRole): string[] {
  switch (role) {
    case 'viewer':
      return ['case.read']
    case 'author':
      return ['case.read', 'case.write']
    case 'admin':
      return ['case.read', 'case.write', 'case.owner']
    case 'system-admin':
      return ['case.read', 'case.write', 'case.owner', 'case.admin']
    default:
      return []
  }
}

/**
 * @deprecated Prefer assigning the member role string directly on the organization member.
 * Kept for older tests and call sites during the Keycloak → Better Auth migration.
 */
export function keycloakRolesForMemberRole (role: MemberRole): string[] {
  return [role]
}

/**
 * Derive the highest member role from a set of client roles.
 * Prefers explicit viewer/author/admin labels, then falls back to case.* scopes.
 */
export function memberRoleFromScopes (scopes: string[]): MemberRole | null {
  const set = new Set(scopes)
  if (set.has('system-admin') || set.has('case.admin')) return 'system-admin'
  if (set.has('admin') || set.has('case.owner')) return 'admin'
  if (set.has('author') || set.has('case.write')) return 'author'
  if (set.has('viewer') || set.has('case.read')) return 'viewer'
  return null
}

export function isMemberRole (value: unknown): value is MemberRole {
  return value === 'viewer' || value === 'author' || value === 'admin' || value === 'system-admin'
}

/**
 * Better Auth's SSO plugin only treats organization roles `owner` and `admin` as
 * allowed to register providers. Persist CASE `system-admin` as a comma-list that
 * includes `owner` so SSO admin APIs accept the bootstrap user.
 */
export function toStoredOrgMemberRole (role: MemberRole): string {
  if (role === 'system-admin') return 'owner,system-admin'
  return role
}

/**
 * Parse a Better Auth member.role value (possibly comma-separated) into the
 * highest OpenCASE MemberRole.
 */
export function parseStoredOrgMemberRole (role: string | null | undefined): MemberRole | null {
  if (!role) return null
  if (isMemberRole(role)) return role
  const parts = role.split(',').map((p) => p.trim()).filter(Boolean)
  for (const candidate of ['system-admin', 'admin', 'author', 'viewer'] as const) {
    if (parts.includes(candidate)) return candidate
  }
  // Bare Better Auth owner → treat as tenant admin for CASE scopes.
  if (parts.includes('owner')) return 'admin'
  return null
}

export function isManagedMembershipRole (name: string): boolean {
  return (TENANT_MEMBERSHIP_ROLES as readonly string[]).includes(name)
}
