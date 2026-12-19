import { afterEach, describe, expect, it } from 'vitest'
import { getAppConfig } from './config'

type ConfigWindow = Window & { OPENCASE_CONFIG?: ReturnType<typeof getAppConfig> }

describe('getAppConfig', () => {
  afterEach(() => {
    delete (window as ConfigWindow).OPENCASE_CONFIG
  })

  it('reads the settings from runtime-config.js', () => {
    const config = {
      opencaseBaseUrl: 'https://case.example.org',
      authBasePath: '/api/auth',
      defaultTenantId: 'system',
    }
    ;(window as ConfigWindow).OPENCASE_CONFIG = config

    expect(getAppConfig()).toEqual(config)
  })

  it('fails without them', () => {
    expect(() => getAppConfig()).toThrow('OpenCASE runtime configuration is missing')
  })
})
