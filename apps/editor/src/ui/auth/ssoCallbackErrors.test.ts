import { describe, expect, it } from 'vitest'
import {
  clearAuthErrorFromLocation,
  formatSsoCallbackError,
  readAuthErrorFromLocation,
} from './ssoCallbackErrors'

describe('ssoCallbackErrors', () => {
  it('reads error from document search (Better Auth + hash router)', () => {
    expect(readAuthErrorFromLocation({
      search: '?error=account+not+linked',
      hash: '#/login',
    })).toBe('account not linked')
  })

  it('reads error from hash query', () => {
    expect(readAuthErrorFromLocation({
      search: '',
      hash: '#/login?error=access_denied',
    })).toBe('access_denied')
  })

  it('formats account not linked', () => {
    const msg = formatSsoCallbackError('account+not+linked')
    expect(msg).toMatch(/could not be linked/i)
  })

  it('clears error from the search string', () => {
    const calls: string[] = []
    clearAuthErrorFromLocation(
      { replaceState: (_s, _t, url) => { calls.push(String(url)) } },
      { pathname: '/', search: '?error=account+not+linked', hash: '#/login' },
    )
    expect(calls).toEqual(['/#/login'])
  })
})
