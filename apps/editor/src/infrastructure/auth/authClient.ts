import { createAuthClient } from 'better-auth/react'
import { organizationClient } from 'better-auth/client/plugins'
import { ssoClient } from '@better-auth/sso/client'
import { getAppConfig } from '@/app/config'

/**
 * Better Auth browser client pointed at the OpenCASE API.
 * In Docker the Editor shares the API origin; locally `VITE_OPENCASE_BASE_URL` may differ.
 */
export function createEditorAuthClient () {
  const { opencaseBaseUrl, authBasePath } = getAppConfig()
  return createAuthClient({
    baseURL: opencaseBaseUrl,
    basePath: authBasePath,
    plugins: [organizationClient(), ssoClient()],
  })
}

export type EditorAuthClient = ReturnType<typeof createEditorAuthClient>

/** Lazy singleton so Vite env is read after the app boots. */
let _client: EditorAuthClient | null = null

export function getAuthClient (): EditorAuthClient {
  if (!_client) _client = createEditorAuthClient()
  return _client
}
