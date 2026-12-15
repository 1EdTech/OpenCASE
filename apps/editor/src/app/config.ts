type AppConfig = {
  opencaseBaseUrl: string
  /** Better Auth base path on the OpenCASE API (default `/api/auth`). */
  authBasePath: string
  /** The OpenCASE tenant users sign in to; `system` unless VITE_DEFAULT_TENANT_ID overrides it. */
  defaultTenantId: string
}

function readRequiredEnv (key: string, fallback?: string): string {
  const value = (import.meta.env[key] as unknown as string | undefined) ?? fallback
  if (!value) throw new Error(`Missing required env var: ${key}`)
  return value
}

function readOptionalEnv (key: string): string | null {
  const value = (import.meta.env[key] as unknown as string | undefined) ?? null
  return value?.trim() || null
}

export function getAppConfig (): AppConfig {
  return {
    // Defaults match local OpenCASE API; in Docker the Editor is same-origin.
    opencaseBaseUrl: readRequiredEnv('VITE_OPENCASE_BASE_URL', 'http://localhost:8080'),
    authBasePath: readOptionalEnv('VITE_AUTH_BASE_PATH') ?? '/api/auth',
    defaultTenantId: readOptionalEnv('VITE_DEFAULT_TENANT_ID') ?? 'system',
  }
}
