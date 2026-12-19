import type { CFPackageRepository } from '../ports/CFPackageRepository.js'
import { CaseVersion, TenantId } from '../../../domain/case/value-objects/Identifiers.js'
import { CFDocument } from '../../../domain/case/entities/CFDocument.js'
import { CFItem } from '../../../domain/case/entities/CFItem.js'
import { CFAssociation } from '../../../domain/case/entities/CFAssociation.js'
import { CFPackage } from '../../../domain/case/entities/CFPackage.js'
import type { FileFrameworkStore } from '../../../infrastructure/persistence/file/FileFrameworkStore.js'
import { JsonSchemaValidator } from '../../../infrastructure/validation/JsonSchemaValidator.js'
import { assertDocumentMutable } from '../services/assertDocumentMutable.js'

export interface UpdateCFItemCommand {
  tenantId: TenantId
  caseVersion: CaseVersion
  sourcedId: string
  payload: any // CFItem JSON
}

export class UpdateCFItem {
  constructor (
    private readonly pkgRepo: CFPackageRepository,
    private readonly store: FileFrameworkStore,
    private readonly validator?: JsonSchemaValidator
  ) {}

  async execute (cmd: UpdateCFItemCommand): Promise<void> {
    const { tenantId, caseVersion, sourcedId, payload } = cmd

    // Validate against JSON schema if validator is available
    if (this.validator) {
      try {
        const schemaName = caseVersion === '1.1' ? 'case-v1p1-cfitem' : 'case-v1p0-cfitem'
        this.validator.validate(schemaName, payload)
      } catch (error: any) {
        throw new Error(`Schema validation failed: ${error.message}`)
      }
    }

    // Find which document this item belongs to
    const storageKey = this.store.getStorageKeyForItem(tenantId, caseVersion, sourcedId)
    if (!storageKey) {
      throw new Error(`CFItem with sourcedId ${sourcedId} not found`)
    }

    assertDocumentMutable(this.store, tenantId, caseVersion, storageKey)

    // Load existing package
    const existingPkg = await this.pkgRepo.load(tenantId, caseVersion, storageKey)
    if (!existingPkg) {
      throw new Error(`CFPackage for CFItem ${sourcedId} not found`)
    }

    // Ensure sourcedId matches
    const itemId = payload.sourcedId ?? payload.identifier
    if (itemId !== sourcedId) {
      throw new Error('sourcedId in payload must match the URL parameter')
    }

    const docJSON = existingPkg.document.toJSON()
    const docURI = docJSON.uri
    // CFDocumentURI must reference the document's own current public
    // identifier — never its storage key, which is an internal detail the
    // document's identifier may differ from (e.g. after a fork).
    const docIdentifier = existingPkg.document.sourcedId

    // Update the specific item
    const updatedItem = CFItem.fromRaw(tenantId, caseVersion, payload, docIdentifier, docURI)
    
    // Replace the item in the items array
    const items = existingPkg.items.map(i => 
      i.sourcedId === sourcedId ? updatedItem : i
    )

    // Keep existing document, associations, rubrics, and definitions
    const updatedPkg = new CFPackage({
      document: existingPkg.document,
      items,
      associations: existingPkg.associations,
      rubrics: existingPkg.rubrics,
      definitions: existingPkg.definitions
    })

    await this.pkgRepo.saveNewVersion(tenantId, caseVersion, updatedPkg, storageKey)
  }
}

