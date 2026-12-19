type AppConfig = {
  opencaseBaseUrl: string
  /** Better Auth's path on the OpenCASE API (default `/api/auth`). */
  authBasePath: string
  /** The OpenCASE tenant users sign in to; `system` unless OPENCASE_DEFAULT_TENANT_ID overrides it. */
  defaultTenantId: string
}

// index.html loads these settings from runtime-config.js before the app. The production image writes that
// file when its container starts (docker/runtime-config.sh); the Vite dev server serves it (vite.config.ts).
export function getAppConfig(): AppConfig {
  const config = (window as Window & { OPENCASE_CONFIG?: AppConfig }).OPENCASE_CONFIG
  if (!config) throw new Error('OpenCASE runtime configuration is missing')
  return config
}
