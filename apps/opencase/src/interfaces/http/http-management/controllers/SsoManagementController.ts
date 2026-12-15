/* eslint-disable @typescript-eslint/explicit-function-return-type */
import type { Request, Response, RequestHandler } from 'express'
import type { AuthDirectory } from '../../../../infrastructure/auth/AuthDirectory.js'
import { requireMatchingTenant } from '../../middleware/tenantAccess.js'
import { logger } from '../../../../infrastructure/logging/Logger.js'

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
 * Per-tenant upstream IdP (OIDC / SAML) management.
 * Connections are stored by Better Auth's SSO plugin and linked to the tenant organization.
 */
export class SsoManagementController {
  constructor (private readonly directory: AuthDirectory) {}

  list: RequestHandler = async (req: Request, res: Response) => {
    try {
      const tenantId = requireMatchingTenant(req, res)
      if (!tenantId) return
      const providers = await this.directory.listSsoProviders(tenantId)
      return res.status(200).json({ providers })
    } catch (error: any) {
      logger.error({ error: error?.message }, 'Failed to list SSO providers')
      return res.status(400).json({ error: error?.message || 'Failed to list SSO providers' })
    }
  }

  /**
   * Unauthenticated listing for the login screen (providerId / protocol / domain only).
   * Does not require a session — used to render "Sign in with …" buttons.
   */
  listLoginOptions: RequestHandler = async (req: Request, res: Response) => {
    try {
      const raw = req.params.tenantId
      const tenantId = (Array.isArray(raw) ? raw[0] : raw)?.trim()
      if (!tenantId) return res.status(400).json({ error: 'Missing tenantId' })
      const providers = await this.directory.listSsoLoginOptions(tenantId)
      return res.status(200).json({ providers })
    } catch (error: any) {
      logger.error({ error: error?.message }, 'Failed to list SSO login options')
      return res.status(400).json({ error: error?.message || 'Failed to list SSO login options' })
    }
  }

  createOidc: RequestHandler = async (req: Request, res: Response) => {
    try {
      const tenantId = requireMatchingTenant(req, res)
      if (!tenantId) return

      const providerId = typeof req.body?.providerId === 'string' ? req.body.providerId.trim() : ''
      const issuer = typeof req.body?.issuer === 'string' ? req.body.issuer.trim() : ''
      const domain = typeof req.body?.domain === 'string' ? req.body.domain.trim() : ''
      const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId.trim() : ''
      const clientSecret = typeof req.body?.clientSecret === 'string' ? req.body.clientSecret : ''
      const authorizationEndpoint = typeof req.body?.authorizationEndpoint === 'string' ? req.body.authorizationEndpoint.trim() : undefined
      const tokenEndpoint = typeof req.body?.tokenEndpoint === 'string' ? req.body.tokenEndpoint.trim() : undefined
      const jwksEndpoint = typeof req.body?.jwksEndpoint === 'string' ? req.body.jwksEndpoint.trim() : undefined
      const userInfoEndpoint = typeof req.body?.userInfoEndpoint === 'string' ? req.body.userInfoEndpoint.trim() : undefined

      if (!providerId || !issuer || !domain || !clientId || !clientSecret) {
        return res.status(400).json({
          error: 'providerId, issuer, domain, clientId, and clientSecret are required',
        })
      }

      const result = await this.directory.registerOidcProvider({
        tenantId,
        providerId,
        issuer,
        domain,
        clientId,
        clientSecret,
        authorizationEndpoint,
        tokenEndpoint,
        jwksEndpoint,
        userInfoEndpoint,
        headers: requestHeaders(req),
      })

      return res.status(201).json({
        providerId: result.providerId,
        redirectURI: result.redirectURI,
        note: 'Register redirectURI as an allowed callback URL at the upstream IdP (e.g. Auth0).',
      })
    } catch (error: any) {
      logger.error({ error: error?.message }, 'Failed to register OIDC SSO provider')
      return res.status(400).json({ error: error?.message || 'Failed to register SSO provider' })
    }
  }

  remove: RequestHandler = async (req: Request, res: Response) => {
    try {
      const tenantId = requireMatchingTenant(req, res)
      if (!tenantId) return
      const raw = req.params.providerId
      const providerId = Array.isArray(raw) ? raw[0] : raw
      if (!providerId) return res.status(400).json({ error: 'Missing providerId' })

      await this.directory.deleteSsoProvider(tenantId, providerId, requestHeaders(req))
      return res.status(200).json({
        status: 'deleted',
        providerId,
        note: 'Existing sessions started through this provider are not revoked automatically.',
      })
    } catch (error: any) {
      logger.error({ error: error?.message }, 'Failed to delete SSO provider')
      return res.status(400).json({ error: error?.message || 'Failed to delete SSO provider' })
    }
  }
}
