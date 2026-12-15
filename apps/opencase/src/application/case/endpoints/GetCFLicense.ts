import { type CFPackageRepository } from '../ports/CFPackageRepository.js'
import { type CaseVersion, type SourcedId, type TenantId } from '../../../domain/case/value-objects/Identifiers.js'
import { logger } from '../../../infrastructure/logging/Logger.js'
import { type FileFrameworkStore } from '../../../infrastructure/persistence/file/FileFrameworkStore.js'

export interface GetCFLicenseQuery {
  tenantId: TenantId
  caseVersion: CaseVersion
  sourcedId: SourcedId
}

export class GetCFLicense {
  constructor (
    private readonly pkgRepo: CFPackageRepository,
    private readonly store: FileFrameworkStore
  ) {}

  async execute (query: GetCFLicenseQuery) {
    const entry = this.store.getDefinitionById(query.tenantId, query.caseVersion, 'CFLicenses', query.sourcedId)
    if (!entry) return null
    return entry.value
  }
}













