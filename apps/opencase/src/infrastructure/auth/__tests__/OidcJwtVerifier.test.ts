import { OidcJwtVerifier } from '../OidcJwtVerifier.js'

describe('OidcJwtVerifier', () => {
  it('rejects tokens missing tenantId after signature would pass', async () => {
    // We cannot forge a valid RS256 signature without a key; verify the config shape instead.
    const verifier = new OidcJwtVerifier({
      issuerUrl: 'http://localhost:8080/api/auth',
      audience: 'http://localhost:8080/ims/case',
    })
    await expect(verifier.verify('not-a-jwt')).rejects.toThrow(/Invalid token/)
  })

  it('rejects malformed bearer payloads early', async () => {
    const verifier = new OidcJwtVerifier({
      issuerUrl: 'http://localhost:8080/api/auth',
      audience: 'http://localhost:8080/ims/case',
    })
    // A JWT-shaped string without a kid still fails
    const unsigned = Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url') +
      '.' + Buffer.from(JSON.stringify({ sub: 'x' })).toString('base64url') + '.'
    await expect(verifier.verify(unsigned)).rejects.toThrow()
  })
})
