import {
  memberRoleFromScopes,
  scopesForMemberRole,
  keycloakRolesForMemberRole,
  isMemberRole,
  toStoredOrgMemberRole,
  parseStoredOrgMemberRole,
} from '../memberRoles.js'

describe('memberRoles', () => {
  it('maps roles to scopes', () => {
    expect(scopesForMemberRole('viewer')).toEqual(['case.read'])
    expect(scopesForMemberRole('author')).toEqual(['case.read', 'case.write'])
    expect(scopesForMemberRole('admin')).toEqual(['case.read', 'case.write', 'case.owner'])
    expect(scopesForMemberRole('system-admin')).toEqual(['case.read', 'case.write', 'case.owner', 'case.admin'])
  })

  it('assigns only the role itself in Keycloak', () => {
    expect(keycloakRolesForMemberRole('author')).toEqual(['author'])
    expect(keycloakRolesForMemberRole('system-admin')).toEqual(['system-admin'])
  })

  it('derives highest role from scopes or labels', () => {
    expect(memberRoleFromScopes(['case.read'])).toBe('viewer')
    expect(memberRoleFromScopes(['viewer'])).toBe('viewer')
    expect(memberRoleFromScopes(['case.read', 'case.write'])).toBe('author')
    expect(memberRoleFromScopes(['author'])).toBe('author')
    expect(memberRoleFromScopes(['case.owner', 'case.read'])).toBe('admin')
    expect(memberRoleFromScopes(['admin'])).toBe('admin')
    expect(memberRoleFromScopes(['system-admin'])).toBe('system-admin')
    expect(memberRoleFromScopes(['case.admin'])).toBe('system-admin')
    expect(memberRoleFromScopes(['admin', 'case.admin'])).toBe('system-admin')
    expect(memberRoleFromScopes([])).toBeNull()
  })

  it('validates role names', () => {
    expect(isMemberRole('viewer')).toBe(true)
    expect(isMemberRole('system-admin')).toBe(true)
    expect(isMemberRole('user')).toBe(false)
  })

  it('stores system-admin with Better Auth owner for SSO admin APIs', () => {
    expect(toStoredOrgMemberRole('system-admin')).toBe('owner,system-admin')
    expect(toStoredOrgMemberRole('admin')).toBe('admin')
    expect(toStoredOrgMemberRole('author')).toBe('author')
  })

  it('parses comma-separated Better Auth member roles', () => {
    expect(parseStoredOrgMemberRole('owner,system-admin')).toBe('system-admin')
    expect(parseStoredOrgMemberRole('system-admin')).toBe('system-admin')
    expect(parseStoredOrgMemberRole('owner')).toBe('admin')
    expect(parseStoredOrgMemberRole('admin,author')).toBe('admin')
    expect(parseStoredOrgMemberRole(null)).toBeNull()
  })
})
