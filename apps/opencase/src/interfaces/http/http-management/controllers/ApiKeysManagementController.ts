/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { type Request, type Response } from 'express'
import type { AuthDirectory } from '../../../../infrastructure/auth/AuthDirectory.js'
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

function authErrorStatus (error: any): number | null {
  const status = error?.statusCode ?? error?.status
  if (typeof status === 'number' && status >= 400 && status < 500) return status
  const msg = String(error?.message ?? error?.body?.message ?? '')
  if (/UNAUTHORIZED|unauthori[sz]ed/i.test(msg)) return 401
  if (/FORBIDDEN|forbidden/i.test(msg)) return 403
  return null
}

/**
 * Management controller for tenant-level API keys.
 *
 * Each API key is an OAuth confidential client with the `client_credentials`
 * grant. External systems exchange clientId/clientSecret at `/api/auth/oauth2/token`
 * (with `resource` = the CASE API resource) for a Bearer JWT.
 */
export class ApiKeysManagementController {
  constructor (private readonly directory: AuthDirectory) {}

  private checkTenantAccess (req: Request, res: Response): string | null {
    const tokenTenantId = (req as any).tenantId as string | undefined
    const rawUrlTenantId = req.params.tenantId
    const urlTenantId = Array.isArray(rawUrlTenantId) ? rawUrlTenantId[0] : rawUrlTenantId
    if (!tokenTenantId || !urlTenantId) {
      res.status(400).json({ error: 'Missing tenantId' })
      return null
    }
    if (tokenTenantId !== urlTenantId) {
      res.status(403).json({ error: 'Tenant mismatch' })
      return null
    }
    return urlTenantId
  }

  list = async (req: Request, res: Response) => {
    try {
      const tenantId = this.checkTenantAccess(req, res)
      if (!tenantId) return

      const keys = await this.directory.listApiKeys(tenantId)
      res.status(200).json({
        apiKeys: keys.map(k => ({
          id: k.id,
          clientId: k.clientId,
          description: k.description,
        })),
      })
    } catch (error: any) {
      logger.error({ error }, 'Failed to list API keys')
      res.status(500).json({ error: error.message || 'Failed to list API keys' })
    }
  }

  create = async (req: Request, res: Response) => {
    try {
      const tenantId = this.checkTenantAccess(req, res)
      if (!tenantId) return

      const description = typeof req.body?.description === 'string'
        ? req.body.description.trim()
        : ''

      const created = await this.directory.createApiKey(
        tenantId,
        description,
        requestHeaders(req),
      )
      logger.info({ tenantId, clientId: created.clientId }, 'Created API key')

      res.status(201).json({
        id: created.id,
        clientId: created.clientId,
        clientSecret: created.clientSecret,
        description: created.description,
      })
    } catch (error: any) {
      const status = authErrorStatus(error)
      logger.error({ error: error?.message, status }, 'Failed to create API key')
      res.status(status ?? 500).json({ error: error.message || 'Failed to create API key' })
    }
  }

  delete = async (req: Request, res: Response) => {
    try {
      const tenantId = this.checkTenantAccess(req, res)
      if (!tenantId) return

      const rawKeyId = req.params.keyId
      const keyId = Array.isArray(rawKeyId) ? rawKeyId[0] : rawKeyId
      if (!keyId) {
        res.status(400).json({ error: 'Missing keyId' })
        return
      }

      const deleted = await this.directory.deleteApiKey(tenantId, keyId)
      if (!deleted) {
        res.status(404).json({ error: 'API key not found' })
        return
      }

      logger.info({ tenantId, keyId }, 'Deleted API key')
      res.status(200).json({ status: 'deleted' })
    } catch (error: any) {
      logger.error({ error }, 'Failed to delete API key')
      res.status(500).json({ error: error.message || 'Failed to delete API key' })
    }
  }
}
