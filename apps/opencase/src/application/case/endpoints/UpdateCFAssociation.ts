import type { CFPackageRepository } from '../ports/CFPackageRepository.js'
import { CaseVersion, TenantId } from '../../../domain/case/value-objects/Identifiers.js'
import { CFPackage } from '../../../domain/case/entities/CFPackage.js'
import { CFAssociation } from '../../../domain/case/entities/CFAssociation.js'
import type { FileFrameworkStore } from '../../../infrastructure/persistence/file/FileFrameworkStore.js'
import { JsonSchemaValidator } from '../../../infrastructure/validation/JsonSchemaValidator.js'
import { assertDocumentMutable } from '../services/assertDocumentMutable.js'

export interface UpdateCFAssociationCommand {
  tenantId: TenantId
  caseVersion: CaseVersion
  sourcedId: string
  payload: any // CFAssociation JSON
}

export class UpdateCFAssociation {
  constructor (
    private readonly pkgRepo: CFPackageRepository,
    private readonly store: FileFrameworkStore,
    private readonly validator?: JsonSchemaValidator
  ) {}

  async execute (cmd: UpdateCFAssociationCommand): Promise<void> {
    const { tenantId, caseVersion, sourcedId, payload } = cmd

    // Validate against JSON schema if validator is available
    if (this.validator) {
      try {
        const schemaName = caseVersion === '1.1' ? 'case-v1p1-cfassociation' : 'case-v1p0-cfassociation'
        this.validator.validate(schemaName, payload)
      } catch (error: any) {
        throw new Error(`Schema validation failed: ${error.message}`)
      }
    }

    // Find which document this association belongs to
    const storageKey = this.store.getStorageKeyForAssociation(tenantId, caseVersion, sourcedId)
    if (!storageKey) {
      throw new Error(`CFAssociation with sourcedId ${sourcedId} not found`)
    }

    assertDocumentMutable(this.store, tenantId, caseVersion, storageKey)

    // Load existing package
    const existingPkg = await this.pkgRepo.load(tenantId, caseVersion, storageKey)
    if (!existingPkg) {
      throw new Error(`CFPackage for CFAssociation ${sourcedId} not found`)
    }

    // Ensure sourcedId matches
    const assocId = payload.sourcedId ?? payload.identifier
    if (assocId !== sourcedId) {
      throw new Error('sourcedId in payload must match the URL parameter')
    }

    // Update the specific association
    const updatedAssociation = CFAssociation.fromRaw(tenantId, caseVersion, payload, {
      documentIdentifiers: [existingPkg.document.sourcedId],
      localNodeIdentifiers: new Set([existingPkg.document.sourcedId, ...existingPkg.items.map(i => i.sourcedId)])
    })
    
    // Replace the association in the associations array
    const associations = existingPkg.associations.map(a => 
      a.sourcedId === sourcedId ? updatedAssociation : a
    )

    // Keep existing document, items, rubrics, and definitions
    const updatedPkg = new CFPackage({
      document: existingPkg.document,
      items: existingPkg.items,
      associations,
      rubrics: existingPkg.rubrics,
      definitions: existingPkg.definitions,
      extensions: existingPkg.extensions
    })

    await this.pkgRepo.saveNewVersion(tenantId, caseVersion, updatedPkg, storageKey)
  }
}

