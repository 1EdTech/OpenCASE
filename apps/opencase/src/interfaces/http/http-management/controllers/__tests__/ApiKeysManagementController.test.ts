import { ApiKeysManagementController } from '../ApiKeysManagementController.js'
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
    user: { sub: 'user-1', scope: 'case.owner case.admin', email: 'admin@example.com' },
    headers: { cookie: 'better-auth.session_token=abc' },
    body: {},
    ...overrides,
  } as any
}

describe('ApiKeysManagementController', () => {
  let directory: jest.Mocked<Pick<AuthDirectory, 'listApiKeys' | 'createApiKey' | 'deleteApiKey'>>
  let controller: ApiKeysManagementController

  beforeEach(() => {
    directory = {
      listApiKeys: jest.fn(),
      createApiKey: jest.fn(),
      deleteApiKey: jest.fn(),
    }
    controller = new ApiKeysManagementController(directory as unknown as AuthDirectory)
  })

  it('lists API keys for the tenant', async () => {
    directory.listApiKeys.mockResolvedValue([
      { id: '1', clientId: 'cid', description: 'demo' },
    ])
    const res = makeRes()
    await controller.list(makeRequest(), res)
    expect(directory.listApiKeys).toHaveBeenCalledWith('system')
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json).toHaveBeenCalledWith({
      apiKeys: [{ id: '1', clientId: 'cid', description: 'demo' }],
    })
  })

  it('passes session headers when creating an API key', async () => {
    directory.createApiKey.mockResolvedValue({
      id: 'db-1',
      clientId: 'generated-client',
      clientSecret: 'secret',
      description: 'My key',
    })
    const res = makeRes()
    await controller.create(makeRequest({ body: { description: 'My key' } }), res)

    expect(directory.createApiKey).toHaveBeenCalledTimes(1)
    const [tenantId, description, headers] = directory.createApiKey.mock.calls[0]
    expect(tenantId).toBe('system')
    expect(description).toBe('My key')
    expect(headers).toBeInstanceOf(Headers)
    expect((headers as Headers).get('cookie')).toContain('better-auth.session_token=abc')
    expect(res.status).toHaveBeenCalledWith(201)
    expect(res.json).toHaveBeenCalledWith({
      id: 'db-1',
      clientId: 'generated-client',
      clientSecret: 'secret',
      description: 'My key',
    })
  })

  it('maps Better Auth unauthorized errors to 401', async () => {
    const err: any = new Error('UNAUTHORIZED')
    err.statusCode = 401
    directory.createApiKey.mockRejectedValue(err)
    const res = makeRes()
    await controller.create(makeRequest({ body: { description: 'x' } }), res)
    expect(res.status).toHaveBeenCalledWith(401)
  })

  it('deletes an API key', async () => {
    directory.deleteApiKey.mockResolvedValue(true)
    const res = makeRes()
    await controller.delete(makeRequest({ params: { tenantId: 'system', keyId: 'k1' } }), res)
    expect(directory.deleteApiKey).toHaveBeenCalledWith('system', 'k1')
    expect(res.status).toHaveBeenCalledWith(200)
  })
})
