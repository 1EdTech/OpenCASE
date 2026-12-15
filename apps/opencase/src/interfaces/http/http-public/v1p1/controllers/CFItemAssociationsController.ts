import type { Request, Response } from 'express'
import { GetCFItemAssociations } from '../../../../../application/case/endpoints/GetCFItemAssociations.js'
import { StatusInfoFormatter } from '../../../../../infrastructure/http/StatusInfoFormatter.js'
import { absolutizeCaseUris, applyQueryToArray, getBaseUrl, parseCaseQueryParams, setEtagAndHandleNotModified, setPaginationHeaders, stripOpenCaseExtensions, wantsOpenCaseExtensions } from '../utils/httpUtils.js'
import { getParam } from '../../../utils/expressParams.js'
import type { FileFrameworkStore } from '../../../../../infrastructure/persistence/file/FileFrameworkStore.js'

export class CFItemAssociationsControllerV1p1 {
  constructor (
    private readonly getCFItemAssociations: GetCFItemAssociations,
    private readonly store: FileFrameworkStore
  ) {}

  getById = async (req: Request, res: Response) => {
    try {
      const sourcedId = getParam(req, 'id')
      const parsed = parseCaseQueryParams(req)
      if (!parsed.ok) return res.status(parsed.status).json(parsed.body)

      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      if (!sourcedId || !uuidRegex.test(sourcedId)) {
        return res.status(404).json(StatusInfoFormatter.invalidUUID('The supplied identifier is not a valid UUID.'))
      }

      // Global lookup — IDs are globally unique across all tenants
      const resolved = this.store.resolveItemGlobal(sourcedId)
      if (!resolved) {
        return res.status(404).json(StatusInfoFormatter.notFound('The requested CFItem was not found.'))
      }

      if (resolved.version !== '1.1') {
        return res.status(409).json(StatusInfoFormatter.internalError(
          `CFItem '${sourcedId}' exists in CASE v1p0. Use GET /ims/case/v1p0/CFItems/${sourcedId}/CFAssociations (and related v1p0 endpoints).`
        ))
      }

      // Access control: check parent framework's license
      if (!(req as any).isAuthenticated) {
        if (!this.store.isDocumentPublic(resolved.tenantId, '1.1', resolved.docStorageKey)) {
          return res.status(401).json(StatusInfoFormatter.unauthorized('Authentication required to access this item.'))
        }
      }

      const result = await this.getCFItemAssociations.execute({
        tenantId: resolved.tenantId,
        caseVersion: '1.1',
        sourcedId
      })

      if (!result) {
        return res.status(404).json(StatusInfoFormatter.notFound('The requested CFItem was not found.'))
      }

      // Apply query params to the associations array (filter/sort/paging/fields)
      let responseBody: any = { ...result }
      let total = 0
      if (result?.CFAssociations) {
        const applied = applyQueryToArray(result.CFAssociations, parsed.value)
        if (!applied.ok) return res.status(applied.status).json(applied.body)
        responseBody = {
          CFItem: result.CFItem,
          CFAssociations: applied.items
        }
        total = applied.total
      }

      const baseUrl = getBaseUrl(req)
      let body = absolutizeCaseUris(responseBody, baseUrl)
      if (!wantsOpenCaseExtensions(req)) { body = stripOpenCaseExtensions(body) }
      setPaginationHeaders(req, res, total, parsed.value)
      if (setEtagAndHandleNotModified(req, res, body)) return
      return res.status(200).json(body)
    } catch (error: any) {
      if (error.status === 401) {
        return res.status(401).json(StatusInfoFormatter.unauthorized(error.message))
      }
      if (error.status === 403) {
        return res.status(403).json(StatusInfoFormatter.forbidden(error.message))
      }
      if (error.status === 429) {
        return res.status(429).json(StatusInfoFormatter.serverBusy(error.message))
      }
      return res.status(500).json(StatusInfoFormatter.internalError(error.message || 'An internal server error occurred.'))
    }
  }
}













