import { Request, Response } from 'express'
import { UpdateCFAssociation } from '../../../../application/case/endpoints/UpdateCFAssociation.js'
import { DeleteCFAssociation } from '../../../../application/case/endpoints/DeleteCFAssociation.js'
import { getParam } from '../../utils/expressParams.js'
import { getCaseVersion } from '../../utils/caseVersion.js'

export class CFAssociationsManagementController {
  constructor (
    private readonly updateCFAssociation: UpdateCFAssociation,
    private readonly deleteCFAssociation: DeleteCFAssociation
  ) {}

  update = async (req: Request, res: Response) => {
    try {
      const tenantId = (req as any).tenantId ?? 'demo'
      const urlTenantId = getParam(req, 'tenantId')
      const sourcedId = getParam(req, 'id')
      const caseVersion = getCaseVersion(req, { default: '1.1' })!

      // Verify tenant from JWT matches URL parameter
      if (urlTenantId && urlTenantId !== tenantId) {
        return res.status(403).json({ error: 'Tenant mismatch - authenticated tenant does not match URL parameter' })
      }
      if (!sourcedId) return res.status(400).json({ error: 'Missing id' })

      await this.updateCFAssociation.execute({
        tenantId,
        caseVersion,
        sourcedId,
        payload: req.body
      })

      res.status(200).json({ status: 'updated' })
    } catch (error: any) {
      if (error.message?.includes('not found')) {
        return res.status(404).json({ error: error.message })
      }
      if (error.name === 'ReadOnlyDocumentError' || error.message?.includes('read-only')) {
        return res.status(403).json({ error: error.message })
      }
      if (error.message?.includes('Schema validation failed')) {
        return res.status(400).json({
          error: 'validation_failed',
          message: error.message
        })
      }
      return res.status(400).json({ error: error.message || 'Update failed' })
    }
  }

  delete = async (req: Request, res: Response) => {
    try {
      const tenantId = (req as any).tenantId ?? 'demo'
      const urlTenantId = getParam(req, 'tenantId')
      const sourcedId = getParam(req, 'id')
      const caseVersion = getCaseVersion(req, { default: '1.1' })!

      // Verify tenant from JWT matches URL parameter
      if (urlTenantId && urlTenantId !== tenantId) {
        return res.status(403).json({ error: 'Tenant mismatch - authenticated tenant does not match URL parameter' })
      }
      if (!sourcedId) return res.status(400).json({ error: 'Missing id' })

      await this.deleteCFAssociation.execute({
        tenantId,
        caseVersion,
        sourcedId
      })

      res.status(200).json({ status: 'deleted' })
    } catch (error: any) {
      if (error.message?.includes('not found')) {
        return res.status(404).json({ error: error.message })
      }
      if (error.name === 'ReadOnlyDocumentError' || error.message?.includes('read-only')) {
        return res.status(403).json({ error: error.message })
      }
      return res.status(400).json({ error: error.message || 'Delete failed' })
    }
  }
}

