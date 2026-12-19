import { describe, expect, it } from 'vitest'
import {
  tokenHasCaseOwner,
  tokenHasSystemAdmin,
  scopesHaveCaseOwner,
  scopesHaveSystemAdmin,
  scopesForRoleLabel,
} from './tokenScopes'

function makeToken (payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url')
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${header}.${body}.sig`
}

describe('tokenScopes', () => {
  it('detects case.owner from scope claim', () => {
    expect(tokenHasCaseOwner(makeToken({ scope: 'case.read case.owner' }))).toBe(true)
  })

  it('detects admin membership role as tenant admin', () => {
    expect(tokenHasCaseOwner(makeToken({
      resource_access: { 'tenant-demo': { roles: ['admin'] } },
    }))).toBe(true)
  })

  it('detects case.owner from resource_access roles', () => {
    expect(tokenHasCaseOwner(makeToken({
      resource_access: { 'tenant-demo': { roles: ['case.owner'] } },
    }))).toBe(true)
  })

  it('returns false for author-only tokens', () => {
    expect(tokenHasCaseOwner(makeToken({ scope: 'case.read case.write author' }))).toBe(false)
  })

  it('detects System Admin from the role or the case.admin scope', () => {
    expect(tokenHasSystemAdmin(makeToken({ resource_access: { 'tenant-system': { roles: ['system-admin'] } } }))).toBe(true)
    expect(tokenHasSystemAdmin(makeToken({ scope: 'case.admin' }))).toBe(true)
    expect(tokenHasSystemAdmin(makeToken({ resource_access: { 'tenant-system': { roles: ['admin'] } } }))).toBe(false)
    expect(tokenHasCaseOwner(makeToken({ resource_access: { 'tenant-system': { roles: ['system-admin'] } } }))).toBe(true)
  })

  it('detects case.admin (system admin) as tenant admin for UI', () => {
    expect(tokenHasCaseOwner(makeToken({
      resource_access: { 'tenant-system': { roles: ['case.admin'] } },
    }))).toBe(true)
  })

  it('gates admin UI from session membership scopes without a JWT', () => {
    expect(scopesHaveCaseOwner(['case.read', 'case.write', 'case.owner', 'admin'])).toBe(true)
    expect(scopesHaveCaseOwner(['case.read', 'case.write', 'author'])).toBe(false)
    expect(scopesHaveSystemAdmin(['case.admin', 'system-admin'])).toBe(true)
    expect(scopesHaveSystemAdmin(['case.owner', 'admin'])).toBe(false)
    expect(scopesForRoleLabel('admin')).toEqual(['case.read', 'case.write', 'case.owner'])
    expect(scopesForRoleLabel('owner,system-admin')).toEqual([
      'case.read', 'case.write', 'case.owner', 'case.admin',
    ])
  })
})
