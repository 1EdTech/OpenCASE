/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin, type PreviewServer, type ViteDevServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Serves the editor's settings as the production image writes them (docker/runtime-config.sh), from the
// same four variables, in the environment or a .env file. Only these settings reach the browser.
function runtimeConfig(): Plugin {
  const serve = (server: ViteDevServer | PreviewServer) => {
    const env = loadEnv(server.config.mode, process.cwd(), 'OPENCASE_')
    const config = {
      opencaseBaseUrl: env.OPENCASE_BASE_URL || 'http://localhost:8080',
      oidcAuthority: env.OPENCASE_OIDC_AUTHORITY || 'http://localhost:8081/realms/opencase',
      oidcClientIdPrefix: env.OPENCASE_OIDC_CLIENT_ID_PREFIX || 'tenant-',
      defaultTenantId: env.OPENCASE_DEFAULT_TENANT_ID || 'system',
    }
    server.middlewares.use('/runtime-config.js', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript')
      res.end(`window.OPENCASE_CONFIG = Object.freeze(${JSON.stringify(config)});\n`)
    })
  }
  return { name: 'opencase-runtime-config', configureServer: serve, configurePreviewServer: serve }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), runtimeConfig()],
  server: {
    // Allow any host when running behind a reverse proxy (Traefik)
    allowedHosts: true,
  },
  resolve: {
    alias: {
      '@': path.resolve(path.dirname(fileURLToPath(import.meta.url)), './src'),
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
  },
})

