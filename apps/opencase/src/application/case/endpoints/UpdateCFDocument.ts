import type { CFPackageRepository } from '../ports/CFPackageRepository.js'
import { CaseVersion, TenantId } from '../../../domain/case/value-objects/Identifiers.js'
import { CFDocument } from '../../../domain/case/entities/CFDocument.js'
import { CFItem } from '../../../domain/case/entities/CFItem.js'
import { CFAssociation } from '../../../domain/case/entities/CFAssociation.js'
import { CFPackage } from '../../../domain/case/entities/CFPackage.js'
import { JsonSchemaValidator } from '../../../infrastructure/validation/JsonSchemaValidator.js'
import type { FileFrameworkStore } from '../../../infrastructure/persistence/file/FileFrameworkStore.js'
import { assertDocumentMutable } from '../services/assertDocumentMutable.js'

export interface UpdateCFDocumentCommand {
  tenantId: TenantId
  caseVersion: CaseVersion
  sourcedId: string
  payload: any // CFDocument JSON
}

export class UpdateCFDocument {
  constructor (
    private readonly pkgRepo: CFPackageRepository,
    private readonly store: FileFrameworkStore,
    private readonly validator?: JsonSchemaValidator
  ) {}

  async execute (cmd: UpdateCFDocumentCommand): Promise<void> {
    const { tenantId, caseVersion, sourcedId, payload } = cmd

    // Validate against JSON schema if validator is available
    if (this.validator) {
      try {
        const schemaName = caseVersion === '1.1' ? 'case-v1p1-cfdocument' : 'case-v1p0-cfdocument'
        this.validator.validate(schemaName, payload)
      } catch (error: any) {
        throw new Error(`Schema validation failed: ${error.message}`)
      }
    }

    // Load existing package
    const storageKey = this.store.resolveStorageKey(tenantId, caseVersion, sourcedId)
    const existingPkg = storageKey ? await this.pkgRepo.load(tenantId, caseVersion, storageKey) : null
    if (!existingPkg || !storageKey) {
      throw new Error(`CFDocument with sourcedId ${sourcedId} not found`)
    }

    assertDocumentMutable(this.store, tenantId, caseVersion, storageKey)

    // Create updated document from payload
    const updatedDocument = CFDocument.fromRaw(tenantId, caseVersion, payload)
    
    // Ensure sourcedId matches
    if (updatedDocument.sourcedId !== sourcedId) {
      throw new Error('sourcedId in payload must match the URL parameter')
    }

    const docId = updatedDocument.sourcedId
    const docJSON = updatedDocument.toJSON()
    const docURI = docJSON.uri

    // Update items with new document URI if needed
    const items = existingPkg.items.map(i => {
      const itemJSON = i.toJSON()
      // Update CFDocumentURI to point to updated document
      if (itemJSON.CFDocumentURI) {
        itemJSON.CFDocumentURI.uri = docURI
        itemJSON.CFDocumentURI.identifier = docId
      }
      return CFItem.fromRaw(tenantId, caseVersion, itemJSON, docId, docURI)
    })

    // Keep existing associations, rubrics, and definitions
    const associations = existingPkg.associations
    const rubrics = existingPkg.rubrics
    const definitions = existingPkg.definitions

    const updatedPkg = new CFPackage({
      document: updatedDocument,
      items,
      associations,
      rubrics,
      definitions,
      extensions: existingPkg.extensions
    })

    await this.pkgRepo.saveNewVersion(tenantId, caseVersion, updatedPkg, storageKey)
  }
}

