import { SsoManagementController } from '../SsoManagementController.js'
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
    headers: { cookie: 'session=abc' },
    body: {},
    ...overrides,
  } as any
}

describe('SsoManagementController', () => {
  let directory: jest.Mocked<AuthDirectory>
  let controller: SsoManagementController

  beforeEach(() => {
    directory = {
      listSsoProviders: jest.fn(),
      registerOidcProvider: jest.fn(),
      deleteSsoProvider: jest.fn(),
    } as any
    controller = new SsoManagementController(directory)
  })

  it('lists providers for the tenant', async () => {
    directory.listSsoProviders.mockResolvedValue([
      { providerId: 'auth0', issuer: 'https://x.auth0.com', domain: 'example.com', organizationId: 'org1', protocol: 'oidc' },
    ])
    const res = makeRes()
    await controller.list(makeRequest(), res, jest.fn())
    expect(directory.listSsoProviders).toHaveBeenCalledWith('system')
    expect(res.status).toHaveBeenCalledWith(200)
  })

  it('lists public login options without requiring a session', async () => {
    directory.listSsoLoginOptions = jest.fn().mockResolvedValue([
      { providerId: 'auth0', protocol: 'oidc', domain: 'example.com' },
    ])
    const res = makeRes()
    await controller.listLoginOptions(
      { params: { tenantId: 'system' } } as any,
      res,
      jest.fn(),
    )
    expect(directory.listSsoLoginOptions).toHaveBeenCalledWith('system')
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json).toHaveBeenCalledWith({
      providers: [{ providerId: 'auth0', protocol: 'oidc', domain: 'example.com' }],
    })
  })

  it('registers an OIDC provider and returns redirectURI', async () => {
    directory.registerOidcProvider.mockResolvedValue({
      providerId: 'auth0',
      redirectURI: 'http://localhost:8080/api/auth/sso/callback/auth0',
    })
    const res = makeRes()
    await controller.createOidc(
      makeRequest({
        body: {
          providerId: 'auth0',
          issuer: 'https://x.auth0.com',
          domain: 'example.com',
          clientId: 'cid',
          clientSecret: 'secret',
          authorizationEndpoint: 'https://x.auth0.com/authorize',
          tokenEndpoint: 'https://x.auth0.com/oauth/token',
        },
      }),
      res,
      jest.fn(),
    )
    expect(directory.registerOidcProvider).toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(201)
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      redirectURI: expect.stringContaining('/api/auth/sso/callback/'),
    }))
  })

  it('rejects incomplete OIDC registration', async () => {
    const res = makeRes()
    await controller.createOidc(makeRequest({ body: { providerId: 'x' } }), res, jest.fn())
    expect(res.status).toHaveBeenCalledWith(400)
    expect(directory.registerOidcProvider).not.toHaveBeenCalled()
  })

  it('deletes a provider scoped to the tenant', async () => {
    directory.deleteSsoProvider.mockResolvedValue(undefined)
    const res = makeRes()
    await controller.remove(
      makeRequest({ params: { tenantId: 'system', providerId: 'auth0' } }),
      res,
      jest.fn(),
    )
    expect(directory.deleteSsoProvider).toHaveBeenCalledWith('system', 'auth0', expect.any(Headers))
    expect(res.status).toHaveBeenCalledWith(200)
  })
})
