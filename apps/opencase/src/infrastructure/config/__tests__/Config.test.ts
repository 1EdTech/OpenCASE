import { loadConfig } from '../Config.js'

describe('Config', () => {
  const originalEnv = process.env

  beforeEach(() => {
    jest.resetModules()
    process.env = { ...originalEnv }
  })

  afterAll(() => {
    process.env = originalEnv
  })

  describe('loadConfig', () => {
    it('should load default values when env vars are not set', () => {
      delete process.env.NODE_ENV
      delete process.env.PORT
      delete process.env.CASE_DATA_DIR
      delete process.env.PUBLIC_BASE_URL
      delete process.env.OIDC_ISSUER_URL
      delete process.env.BETTER_AUTH_SECRET
      delete process.env.AUTH_SECRET
      delete process.env.AUTH_BOOTSTRAP_SYSTEM_ADMIN
      delete process.env.AUTH_SYSTEM_ADMIN_EMAIL
      delete process.env.AUTH_SYSTEM_ADMIN_PASSWORD
      delete process.env.ADMIN_PASSWORD
      delete process.env.DEFAULT_TENANT_ID
      delete process.env.OPENCASE_HOSTNAME
      delete process.env.OPENCASE_SCHEME
      delete process.env.OPENCASE_PORT_SUFFIX

      const config = loadConfig()

      expect(config.httpPort).toBe(8080)
      expect(config.caseDataDir).toBe('data')
      expect(config.publicBaseUrl).toBe('http://localhost:8080')
      expect(config.oidcIssuerUrl).toBe('http://localhost:8080/api/auth')
      expect(config.authCaseResource).toBe('http://localhost:8080/ims/case')
      expect(config.authBootstrapSystemAdmin).toBe(true)
      expect(config.authSystemAdminEmail).toBe('system-admin@example.com')
      expect(config.authSystemAdminPassword).toBe('admin')
      expect(config.defaultTenantId).toBe('system')
      expect(config.ssoOrgClaim).toBe('org_id')
      expect(config.cgeTokenUrl).toBe('')
      expect(config.cgeApiBaseUrl).toBe('')
      expect(config.authSecret.length).toBeGreaterThanOrEqual(32)
    })

    it('should default AUTH_BOOTSTRAP_SYSTEM_ADMIN to false in production when not set', () => {
      process.env.NODE_ENV = 'production'
      process.env.BETTER_AUTH_SECRET = 'production-secret-at-least-32-characters-long'
      delete process.env.AUTH_BOOTSTRAP_SYSTEM_ADMIN

      const config = loadConfig()

      expect(config.authBootstrapSystemAdmin).toBe(false)
    })

    it('should load values from environment variables', () => {
      process.env.PORT = '3000'
      process.env.CASE_DATA_DIR = '/custom/data'
      process.env.PUBLIC_BASE_URL = 'https://opencase.example.com'
      process.env.OIDC_ISSUER_URL = 'https://opencase.example.com/api/auth'
      process.env.BETTER_AUTH_SECRET = 'custom-secret-at-least-32-characters-xx'
      process.env.AUTH_BOOTSTRAP_SYSTEM_ADMIN = 'true'
      process.env.AUTH_SYSTEM_ADMIN_EMAIL = 'admin@example.com'
      process.env.AUTH_SYSTEM_ADMIN_PASSWORD = 's3cret'
      process.env.DEFAULT_TENANT_ID = 'acme'
      process.env.AUTH_CASE_RESOURCE = 'https://opencase.example.com/ims/case'
      process.env.AUTH_TRUSTED_ORIGINS = 'https://opencase.example.com,https://editor.example.com'

      const config = loadConfig()

      expect(config.httpPort).toBe(3000)
      expect(config.caseDataDir).toBe('/custom/data')
      expect(config.publicBaseUrl).toBe('https://opencase.example.com')
      expect(config.oidcIssuerUrl).toBe('https://opencase.example.com/api/auth')
      expect(config.authCaseResource).toBe('https://opencase.example.com/ims/case')
      expect(config.authBootstrapSystemAdmin).toBe(true)
      expect(config.authSystemAdminEmail).toBe('admin@example.com')
      expect(config.authSystemAdminPassword).toBe('s3cret')
      expect(config.defaultTenantId).toBe('acme')
      expect(config.authTrustedOrigins).toEqual([
        'https://opencase.example.com',
        'https://editor.example.com',
      ])
    })

    it('should reject short secrets in production', () => {
      process.env.NODE_ENV = 'production'
      process.env.BETTER_AUTH_SECRET = 'short'
      expect(() => loadConfig()).toThrow(/BETTER_AUTH_SECRET/)
    })
  })
})
