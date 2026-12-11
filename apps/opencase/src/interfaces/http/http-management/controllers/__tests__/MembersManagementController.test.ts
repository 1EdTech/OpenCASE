import { Request, Response } from 'express'
import { MembersManagementController } from '../MembersManagementController'
import type { KeycloakAdminClient } from '../../../../../infrastructure/keycloak/KeycloakAdminClient'

describe('MembersManagementController', () => {
  let controller: MembersManagementController
  let admin: jest.Mocked<KeycloakAdminClient>
  let responseJson: jest.Mock
  let responseStatus: jest.Mock
  let mockResponse: Partial<Response>

  const makeRequest = (overrides: Record<string, unknown> = {}): Request => ({
    tenantId: 'system',
    params: { tenantId: 'system' },
    body: {},
    user: { sub: 'user-1', azp: 'tenant-system' },
    ...overrides
  }) as unknown as Request

  beforeEach(() => {
    admin = {
      findClientByClientIdPublic: jest.fn().mockResolvedValue({ id: 'client-uuid', clientId: 'tenant-system' }),
      ensureTenantMemberRoles: jest.fn().mockResolvedValue(undefined),
      listUsers: jest.fn().mockResolvedValue([]),
      listUsersWithClientRoles: jest.fn().mockResolvedValue([]),
      getUserClientRoleMappings: jest.fn().mockResolvedValue([]),
      getUserById: jest.fn().mockResolvedValue({ id: 'u-1', email: 'u1@x.org' }),
      deleteUser: jest.fn().mockResolvedValue(true),
      isMemberRoleProvisioned: jest.fn().mockResolvedValue(false),
      markMemberRoleProvisioned: jest.fn().mockResolvedValue(undefined),
      setMemberRole: jest.fn().mockResolvedValue(undefined),
      removeClientRoles: jest.fn().mockResolvedValue(undefined)
    } as any

    controller = new MembersManagementController(admin, {
      clientIdPrefix: 'tenant-',
      defaultTenantId: 'system'
    })

    responseJson = jest.fn()
    responseStatus = jest.fn().mockReturnValue({ json: responseJson })
    mockResponse = { status: responseStatus, json: responseJson }
  })

  describe('list', () => {
    it('lists every realm user, with a null role for users who have none', async () => {
      admin.listUsers.mockResolvedValue([
        { id: 'u-admin', username: 'admin@x.org', email: 'admin@x.org' },
        { id: 'u-new', username: 'new@x.org', email: 'new@x.org' }
      ])
      admin.listUsersWithClientRoles.mockResolvedValue([
        { id: 'u-admin', username: 'admin@x.org', email: 'admin@x.org', roles: ['admin', 'case.owner', 'case.read', 'case.write'] }
      ])

      await controller.list(makeRequest(), mockResponse as Response, jest.fn())

      expect(responseStatus).toHaveBeenCalledWith(200)
      expect(responseJson).toHaveBeenCalledWith({
        members: [
          {
            userId: 'u-admin',
            email: 'admin@x.org',
            username: 'admin@x.org',
            role: 'admin',
            scopes: ['case.read', 'case.write', 'case.owner']
          },
          { userId: 'u-new', email: 'new@x.org', username: 'new@x.org', role: null, scopes: [] }
        ]
      })
    })
  })

  describe('update', () => {
    it('removes every managed role when the role is null', async () => {
      await controller.update(
        makeRequest({ params: { tenantId: 'system', userId: 'u-1' }, body: { role: null } }),
        mockResponse as Response,
        jest.fn()
      )

      expect(admin.setMemberRole).toHaveBeenCalledWith('u-1', 'client-uuid', [])
      expect(responseStatus).toHaveBeenCalledWith(200)
      expect(responseJson).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-1', role: null, scopes: [] }))
    })

    it('refuses to grant System Admin unless the caller is a System Admin', async () => {
      await controller.update(
        makeRequest({ params: { tenantId: 'system', userId: 'u-1' }, body: { role: 'system-admin' } }),
        mockResponse as Response,
        jest.fn()
      )

      expect(responseStatus).toHaveBeenCalledWith(403)
      expect(admin.setMemberRole).not.toHaveBeenCalled()
    })

    it('refuses to change a System Admin unless the caller is a System Admin', async () => {
      admin.getUserClientRoleMappings.mockResolvedValue([{ name: 'system-admin' }])

      await controller.update(
        makeRequest({ params: { tenantId: 'system', userId: 'u-1' }, body: { role: 'viewer' } }),
        mockResponse as Response,
        jest.fn()
      )

      expect(responseStatus).toHaveBeenCalledWith(403)
      expect(admin.setMemberRole).not.toHaveBeenCalled()
    })

    it('lets a System Admin grant System Admin', async () => {
      await controller.update(
        makeRequest({
          params: { tenantId: 'system', userId: 'u-1' },
          body: { role: 'system-admin' },
          user: { sub: 'user-1', azp: 'tenant-system', scope: 'case.admin' }
        }),
        mockResponse as Response,
        jest.fn()
      )

      expect(admin.setMemberRole).toHaveBeenCalledWith('u-1', 'client-uuid', ['system-admin'])
      expect(responseJson).toHaveBeenCalledWith(expect.objectContaining({
        role: 'system-admin',
        scopes: ['case.read', 'case.write', 'case.owner', 'case.admin']
      }))
    })

    it('rejects an unknown role', async () => {
      await controller.update(
        makeRequest({ params: { tenantId: 'system', userId: 'u-1' }, body: { role: 'owner' } }),
        mockResponse as Response,
        jest.fn()
      )

      expect(responseStatus).toHaveBeenCalledWith(400)
      expect(admin.setMemberRole).not.toHaveBeenCalled()
    })
  })

  describe('remove', () => {
    it('deletes the user from Keycloak', async () => {
      await controller.remove(makeRequest({ params: { tenantId: 'system', userId: 'u-1' } }), mockResponse as Response, jest.fn())

      expect(admin.deleteUser).toHaveBeenCalledWith('u-1')
      expect(admin.removeClientRoles).not.toHaveBeenCalled()
      expect(responseStatus).toHaveBeenCalledWith(200)
      expect(responseJson).toHaveBeenCalledWith({ status: 'deleted', userId: 'u-1' })
    })

    it('refuses to delete a System Admin unless the caller is a System Admin', async () => {
      admin.getUserClientRoleMappings.mockResolvedValue([{ name: 'system-admin' }])

      await controller.remove(makeRequest({ params: { tenantId: 'system', userId: 'u-1' } }), mockResponse as Response, jest.fn())

      expect(responseStatus).toHaveBeenCalledWith(403)
      expect(admin.deleteUser).not.toHaveBeenCalled()
    })

    it('returns 404 when the user does not exist', async () => {
      admin.deleteUser.mockResolvedValue(false)

      await controller.remove(makeRequest({ params: { tenantId: 'system', userId: 'u-gone' } }), mockResponse as Response, jest.fn())

      expect(responseStatus).toHaveBeenCalledWith(404)
    })

    it('refuses to delete the signed-in user', async () => {
      await controller.remove(makeRequest({ params: { tenantId: 'system', userId: 'user-1' } }), mockResponse as Response, jest.fn())

      expect(responseStatus).toHaveBeenCalledWith(400)
      expect(admin.deleteUser).not.toHaveBeenCalled()
    })
  })

  describe('ensureSelf', () => {
    it('assigns author to a user with no roles who was never provisioned, without an org_id claim', async () => {
      await controller.ensureSelf(makeRequest(), mockResponse as Response, jest.fn())

      expect(admin.setMemberRole).toHaveBeenCalledWith('user-1', 'client-uuid', ['author'])
      expect(responseStatus).toHaveBeenCalledWith(200)
      expect(responseJson).toHaveBeenCalledWith(expect.objectContaining({ status: 'assigned', role: 'author' }))
    })

    it('leaves an existing role alone', async () => {
      admin.getUserClientRoleMappings.mockResolvedValue([{ name: 'viewer' }, { name: 'case.read' }])

      await controller.ensureSelf(makeRequest(), mockResponse as Response, jest.fn())

      expect(admin.setMemberRole).not.toHaveBeenCalled()
      expect(responseJson).toHaveBeenCalledWith(expect.objectContaining({ status: 'unchanged', role: 'viewer' }))
    })

    it('does not give a role back to a user whose roles were removed', async () => {
      admin.isMemberRoleProvisioned.mockResolvedValue(true)

      await controller.ensureSelf(makeRequest(), mockResponse as Response, jest.fn())

      expect(admin.setMemberRole).not.toHaveBeenCalled()
      expect(responseJson).toHaveBeenCalledWith(expect.objectContaining({ status: 'unchanged', role: null }))
    })

    it('refuses tokens not issued to the Editor client, such as API keys', async () => {
      await controller.ensureSelf(
        makeRequest({ user: { sub: 'service-account-1', azp: 'system-api-abc123' } }),
        mockResponse as Response,
        jest.fn()
      )

      expect(responseStatus).toHaveBeenCalledWith(403)
      expect(admin.setMemberRole).not.toHaveBeenCalled()
    })

    it('refuses tenants other than the configured one', async () => {
      await controller.ensureSelf(
        makeRequest({ tenantId: 'other', params: { tenantId: 'other' } }),
        mockResponse as Response,
        jest.fn()
      )

      expect(responseStatus).toHaveBeenCalledWith(403)
      expect(admin.setMemberRole).not.toHaveBeenCalled()
    })
  })
})
