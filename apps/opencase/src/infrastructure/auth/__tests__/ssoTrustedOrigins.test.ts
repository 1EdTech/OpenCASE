import {
  listPendingSsoTrustedOrigins,
  originFromIssuerUrl,
  trustSsoIssuerOrigin,
} from '../ssoTrustedOrigins.js'

describe('ssoTrustedOrigins', () => {
  it('extracts origin from issuer URL', () => {
    expect(originFromIssuerUrl('https://dev-1edtech.us.auth0.com/')).toBe('https://dev-1edtech.us.auth0.com')
    expect(originFromIssuerUrl('not a url')).toBeNull()
  })

  it('holds pending origins until disposed', () => {
    const release = trustSsoIssuerOrigin('https://dev-1edtech.us.auth0.com/')
    expect(listPendingSsoTrustedOrigins()).toContain('https://dev-1edtech.us.auth0.com')
    release()
    expect(listPendingSsoTrustedOrigins()).not.toContain('https://dev-1edtech.us.auth0.com')
  })
})
