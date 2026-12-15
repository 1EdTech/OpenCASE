import { describe, expect, it } from 'vitest'
import { formatApiErrorMessage, HttpError } from './http'

describe('formatApiErrorMessage', () => {
  it('prefers JSON error body over HTTP status text', () => {
    const err = new HttpError(
      'HTTP 400 PUT /management/tenants/system/cge/credentials',
      400,
      'http://localhost/management/tenants/system/cge/credentials',
      { error: 'CGE_CREDENTIALS_ENCRYPTION_KEY is required to store CGE credentials' },
    )
    expect(formatApiErrorMessage(err, 'fallback')).toBe(
      'CGE_CREDENTIALS_ENCRYPTION_KEY is required to store CGE credentials',
    )
  })

  it('falls back when body has no message', () => {
    const err = new HttpError('HTTP 500', 500, 'http://x', null)
    expect(formatApiErrorMessage(err, 'fallback')).toBe('HTTP 500')
  })
})
