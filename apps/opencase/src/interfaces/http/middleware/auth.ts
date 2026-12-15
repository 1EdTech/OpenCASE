import { type Request, type Response, type NextFunction } from 'express'
import type { OidcJwtVerifier } from '../../../infrastructure/auth/OidcJwtVerifier.js'
import type { AuthDirectory } from '../../../infrastructure/auth/AuthDirectory.js'

function requestHeaders (req: Request): Headers {
  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue
    if (Array.isArray(value)) {
      for (const v of value) headers.append(key, v)
    } else {
      headers.set(key, value)
    }
  }
  return headers
}

/**
 * Strict auth middleware — accepts a Bearer JWT or a Better Auth session cookie.
 * Used for management API routes.
 */
export function makeAuthMiddleware (verifier: OidcJwtVerifier, directory?: AuthDirectory) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const header = req.header('authorization')
    if (header?.startsWith('Bearer ')) {
      const token = header.slice('Bearer '.length)
      try {
        const payload = await verifier.verify(token)
        const tenantId = (payload as any).tenantId as string | undefined
        if (!tenantId) {
          return res.status(401).json({ error: 'Invalid token (missing tenantId)' })
        }
        ;(req as any).tenantId = tenantId
        ;(req as any).user = payload
        ;(req as any).isAuthenticated = true
        return next()
      } catch (err: any) {
        return res.status(401).json({ error: 'Invalid token', message: err?.message })
      }
    }

    if (directory) {
      try {
        const user = await directory.sessionToAuthUser(requestHeaders(req))
        if (user) {
          ;(req as any).tenantId = user.tenantId
          ;(req as any).user = user
          ;(req as any).isAuthenticated = true
          return next()
        }
      } catch (err: any) {
        return res.status(401).json({ error: 'Invalid session', message: err?.message })
      }
    }

    return res.status(401).json({ error: 'Missing or invalid Authorization header' })
  }
}

/**
 * Optional auth middleware — JWT or session; anonymous if neither is presented.
 */
export function makeOptionalAuthMiddleware (verifier: OidcJwtVerifier, directory?: AuthDirectory) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const header = req.header('authorization')
    if (header?.startsWith('Bearer ')) {
      const token = header.slice('Bearer '.length)
      try {
        const payload = await verifier.verify(token)
        const tokenTenantId = (payload as any).tenantId as string | undefined
        if (!tokenTenantId) {
          ;(req as any).isAuthenticated = false
          return next()
        }
        ;(req as any).tenantId = tokenTenantId
        ;(req as any).user = payload
        ;(req as any).isAuthenticated = true
        return next()
      } catch (err: any) {
        res.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"')
        return res.status(401).json({ error: 'Invalid token', message: err?.message })
      }
    }

    if (directory) {
      try {
        const user = await directory.sessionToAuthUser(requestHeaders(req))
        if (user) {
          ;(req as any).tenantId = user.tenantId
          ;(req as any).user = user
          ;(req as any).isAuthenticated = true
          return next()
        }
      } catch {
        // fall through to anonymous
      }
    }

    ;(req as any).isAuthenticated = false
    return next()
  }
}
