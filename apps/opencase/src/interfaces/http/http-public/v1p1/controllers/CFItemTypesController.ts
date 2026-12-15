import type { Request, Response } from 'express'
import { GetCFItemType } from '../../../../../application/case/endpoints/GetCFItemType.js'
import { StatusInfoFormatter } from '../../../../../infrastructure/http/StatusInfoFormatter.js'
import { absolutizeCaseUris, applyFieldSelectionToEntity, getBaseUrl, parseCaseQueryParams, setEtagAndHandleNotModified, stripOpenCaseExtensions, wantsOpenCaseExtensions } from '../utils/httpUtils.js'
import { getParam } from '../../../utils/expressParams.js'
import type { FileFrameworkStore } from '../../../../../infrastructure/persistence/file/FileFrameworkStore.js'

export class CFItemTypesControllerV1p1 {
  constructor (
    private readonly getCFItemType: GetCFItemType,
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

      // Global lookup for definitions — resolve tenantId across all tenants
      const resolved = this.store.resolveDefinitionGlobal('CFItemTypes', sourcedId)
      if (!resolved) {
        return res.status(404).json(StatusInfoFormatter.notFound('The requested CFItemType was not found.'))
      }

      const result = await this.getCFItemType.execute({
        tenantId: resolved.tenantId,
        caseVersion: resolved.version,
        sourcedId
      })

      if (!result) {
        return res.status(404).json(StatusInfoFormatter.notFound('The requested CFItemType was not found.'))
      }

      const baseUrl = getBaseUrl(req)
      let entity = { ...result } as any
      if (parsed.value.fields?.length) {
        entity = applyFieldSelectionToEntity(entity, parsed.value.fields)
      }
      let body = absolutizeCaseUris(entity, baseUrl)
      if (!wantsOpenCaseExtensions(req)) { body = stripOpenCaseExtensions(body) }
      res.setHeader('X-Total-Count', String(result.CFItemTypes.length))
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













