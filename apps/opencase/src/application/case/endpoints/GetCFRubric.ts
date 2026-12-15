import { type CFPackageRepository } from '../ports/CFPackageRepository.js'
import { type CaseVersion, type SourcedId, type TenantId } from '../../../domain/case/value-objects/Identifiers.js'
import { logger } from '../../../infrastructure/logging/Logger.js'
import { type FileFrameworkStore } from '../../../infrastructure/persistence/file/FileFrameworkStore.js'
import { CFRubric } from '../../../domain/case/entities/CFRubric.js'

export interface GetCFRubricQuery {
  tenantId: TenantId
  caseVersion: CaseVersion
  sourcedId: SourcedId
}

export class GetCFRubric {
  constructor (
    private readonly pkgRepo: CFPackageRepository,
    private readonly store: FileFrameworkStore
  ) {}

  async execute (query: GetCFRubricQuery) {
    //logger.info({ query }, 'Executing GetCFRubric')

    // Search through all documents to find the rubric
    const documents = this.store.getAllDocuments(query.tenantId, query.caseVersion)

    for (const docMeta of documents) {
      const storageKey = this.store.resolveStorageKey(query.tenantId, query.caseVersion, docMeta.sourcedId)
      if (!storageKey) continue
      const pkg = await this.pkgRepo.load(query.tenantId, query.caseVersion, storageKey)
      if (!pkg) continue

      const rubric = pkg.rubrics.find((r: CFRubric) => {
        return r.identifier === query.sourcedId
      })

      if (rubric) {
        return rubric.toJSON()
      }
    }

    return null
  }
}













