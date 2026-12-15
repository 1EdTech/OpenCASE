import { MembersManagementController } from '../MembersManagementController.js'
import type { AuthDirectory } from '../../../../../infrastructure/auth/AuthDirectory.js'

function makeRes () {
  const res: any = {}
  res.status = jest.fn().mockReturnValue(res)
  res.json = jest.fn().mockReturnValue(res)
  return res
}

function makeRequest (overrides: Record<string, unknown> = {}) {
  return {
    tenantId: 'system',
    params: { tenantId: 'system' },
    user: { sub: 'user-1', scope: 'case.owner admin', email: 'admin@example.com' },
    body: {},
    ...overrides,
  } as any
}

describe('MembersManagementController', () => {
  let directory: jest.Mocked<AuthDirectory>
  let controller: MembersManagementController

  beforeEach(() => {
    directory = {
      listMembers: jest.fn(),
      ensureMember: jest.fn(),
      getMemberRole: jest.fn(),
      updateMemberRole: jest.fn(),
      deleteUser: jest.fn(),
      ensureSelfAuthor: jest.fn(),
      setActiveOrganizationForUser: jest.fn(),
    } as any

    controller = new MembersManagementController(directory, {
      defaultTenantId: 'system',
    })
  })

  it('lists members for the tenant', async () => {
    directory.listMembers.mockResolvedValue([
      { userId: 'u1', email: 'a@b.c', username: 'a', role: 'author', scopes: ['case.read', 'case.write'] },
    ])
    const res = makeRes()
    await controller.list(makeRequest(), res, jest.fn())
    expect(directory.listMembers).toHaveBeenCalledWith('system')
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json).toHaveBeenCalledWith({
      members: [
        { userId: 'u1', email: 'a@b.c', username: 'a', role: 'author', scopes: ['case.read', 'case.write'] },
      ],
    })
  })

  it('creates a member with a temporary password', async () => {
    directory.ensureMember.mockResolvedValue({
      userId: 'u2',
      created: true,
      temporaryPassword: 'temp-pass',
    })
    const res = makeRes()
    await controller.create(
      makeRequest({ body: { email: 'new@example.com', role: 'viewer' } }),
      res,
      jest.fn(),
    )
    expect(directory.ensureMember).toHaveBeenCalledWith('system', 'new@example.com', 'viewer')
    expect(res.status).toHaveBeenCalledWith(201)
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'u2',
      temporaryPassword: 'temp-pass',
      mustChangePassword: true,
      created: true,
    }))
  })

  it('refuses non-system-admin granting system-admin', async () => {
    const res = makeRes()
    await controller.create(
      makeRequest({
        user: { sub: 'user-1', scope: 'case.owner admin', email: 'admin@example.com' },
        body: { email: 'x@y.z', role: 'system-admin' },
      }),
      res,
      jest.fn(),
    )
    expect(res.status).toHaveBeenCalledWith(403)
    expect(directory.ensureMember).not.toHaveBeenCalled()
  })

  it('updates a member role', async () => {
    directory.getMemberRole.mockResolvedValue('author')
    directory.updateMemberRole.mockResolvedValue(undefined)
    const res = makeRes()
    await controller.update(
      makeRequest({ params: { tenantId: 'system', userId: 'u1' }, body: { role: 'viewer' } }),
      res,
      jest.fn(),
    )
    expect(directory.updateMemberRole).toHaveBeenCalledWith('system', 'u1', 'viewer')
    expect(res.status).toHaveBeenCalledWith(200)
  })

  it('clears a member role when role is null', async () => {
    directory.getMemberRole.mockResolvedValue('author')
    directory.updateMemberRole.mockResolvedValue(undefined)
    const res = makeRes()
    await controller.update(
      makeRequest({ params: { tenantId: 'system', userId: 'u1' }, body: { role: null } }),
      res,
      jest.fn(),
    )
    expect(directory.updateMemberRole).toHaveBeenCalledWith('system', 'u1', null)
  })

  it('prevents self-delete', async () => {
    const res = makeRes()
    await controller.remove(
      makeRequest({ params: { tenantId: 'system', userId: 'user-1' } }),
      res,
      jest.fn(),
    )
    expect(res.status).toHaveBeenCalledWith(400)
    expect(directory.deleteUser).not.toHaveBeenCalled()
  })

  it('deletes another user', async () => {
    directory.getMemberRole.mockResolvedValue('author')
    directory.updateMemberRole.mockResolvedValue(undefined)
    directory.deleteUser.mockResolvedValue(true)
    const res = makeRes()
    await controller.remove(
      makeRequest({ params: { tenantId: 'system', userId: 'u2' } }),
      res,
      jest.fn(),
    )
    expect(directory.deleteUser).toHaveBeenCalledWith('u2')
    expect(res.status).toHaveBeenCalledWith(200)
  })

  it('ensureSelf assigns author when missing', async () => {
    directory.ensureSelfAuthor.mockResolvedValue({ assigned: true, role: 'author' })
    directory.setActiveOrganizationForUser.mockResolvedValue(undefined)
    const res = makeRes()
    await controller.ensureSelf(makeRequest(), res, jest.fn())
    expect(directory.ensureSelfAuthor).toHaveBeenCalledWith('system', 'user-1')
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ status: 'assigned', role: 'author' }))
  })

  it('ensureSelf rejects machine tokens', async () => {
    const res = makeRes()
    await controller.ensureSelf(
      makeRequest({ user: { sub: 'sa-1', scope: 'case.read' } }),
      res,
      jest.fn(),
    )
    expect(res.status).toHaveBeenCalledWith(403)
    expect(directory.ensureSelfAuthor).not.toHaveBeenCalled()
  })
})
