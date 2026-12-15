import { randomUUID } from 'node:crypto'
import type { CFPackageRepository } from '../ports/CFPackageRepository.js'
import { CaseApiClient } from '../../../infrastructure/http/CaseApiClient.js'
import { normalizeCfPackageData, type CFPackageResponse } from '../cfPackageShape.js'
import { JsonSchemaValidator } from '../../../infrastructure/validation/JsonSchemaValidator.js'
import { CaseVersion, TenantId } from '../../../domain/case/value-objects/Identifiers.js'
import { CFDocument } from '../../../domain/case/entities/CFDocument.js'
import { CFItem } from '../../../domain/case/entities/CFItem.js'
import { CFAssociation } from '../../../domain/case/entities/CFAssociation.js'
import { CFRubric } from '../../../domain/case/entities/CFRubric.js'
import { CFPackage } from '../../../domain/case/entities/CFPackage.js'
import { logger } from '../../../infrastructure/logging/Logger.js'
import { OPENCASE_EXT_KEY, stripOpenCaseExtensions } from '../services/openCaseExtensions.js'
import { deriveSourcePackageURI } from '../services/packageUri.js'
import { mintForkedIdentifiers } from '../services/mirrorFork.js'
import { coerceMistypedStrings } from '../services/coerceMistypedStrings.js'
import type { ImportDocumentFlags } from '../types/ImportDocumentFlags.js'

export interface ImportFrameworkCommand {
  tenantId: TenantId
  caseVersion: CaseVersion
  endpointUrl?: string
  accessToken?: string
  cfPackage?: any
  validateSchema?: boolean
  schemaName?: string
  /** Optional import flags — omit for standard editable imports (default). */
  documentFlags?: ImportDocumentFlags
  /** Publisher CFPackage URL — used for provenance when importing from cfPackage JSON. */
  sourcePackageUri?: string
  /** Write a new version of this stored document (refreshing a read-only cache) instead of creating a new one. */
  storageKey?: string
}

export interface ImportFrameworkResult {
  docId: string
  version: number
  validationWarnings?: string[]
}

/**
 * Record source provenance after incoming OpenCASE state has been removed.
 * Editable imports get local identities. Read-only caches keep source identities.
 */
function injectSourceProvenance (
  docPayload: any,
  endpointUrl?: string,
  documentFlags?: ImportDocumentFlags
): any {
  const existing = docPayload.extensions ?? {}

  const extPatch: Record<string, unknown> = {
    // Only record a source URL when one is known — pasted JSON whose source
    // can't be derived has none, so the field is left off entirely rather
    // than written as undefined.
    ...(endpointUrl ? { sourcePackageURI: endpointUrl } : {}),
    isModifiedFromSource: documentFlags?.readOnly !== true,
    importedAt: new Date().toISOString(),
    // An imported CFPackage carries its associations to other frameworks inline,
    // and there is no way to import alignment frameworks.
    alignmentStorage: 'inline',
  }

  if (documentFlags?.readOnly === true) {
    extPatch.readOnly = true
  }
  if (documentFlags?.cgeFrameworkId) {
    extPatch.cgeFrameworkId = documentFlags.cgeFrameworkId
  }
  if (documentFlags?.linkedFromDocId) {
    extPatch.linkedFromDocId = documentFlags.linkedFromDocId
  }
  if (documentFlags?.cgeCachedAt) {
    extPatch.cgeCachedAt = documentFlags.cgeCachedAt
  }

  return {
    ...docPayload,
    extensions: {
      ...existing,
      [OPENCASE_EXT_KEY]: extPatch
    }
  }
}

export class ImportFramework {
  constructor(
    private readonly pkgRepo: CFPackageRepository,
    private readonly apiClient: CaseApiClient,
    private readonly validator?: JsonSchemaValidator
  ) {}

  async execute (cmd: ImportFrameworkCommand): Promise<ImportFrameworkResult> {
    const { tenantId, caseVersion, endpointUrl, accessToken, cfPackage, validateSchema, schemaName, documentFlags, sourcePackageUri, storageKey: existingStorageKey } = cmd

    if (!endpointUrl && !cfPackage) {
      throw new Error('Either endpointUrl or cfPackage must be provided')
    }

    // Provider extensions are kept verbatim, but any `ext:opencase` in the source is
    // discarded on every entity — OpenCASE's own state (publicAccess, readOnly, layout…)
    // must never be settable through an imported file.
    let sourceCFPackage: CFPackageResponse['CFPackage']
    if (endpointUrl) {
      logger.info({ tenantId, caseVersion, endpointUrl }, 'Importing framework from endpoint')
      const response = await this.apiClient.fetchCFPackage(endpointUrl, accessToken)
      const source = stripOpenCaseExtensions(response.CFPackage)
      sourceCFPackage = {
        ...source,
        CFDocument: injectSourceProvenance(source.CFDocument, endpointUrl, documentFlags)
      }
    } else {
      logger.info({ tenantId, caseVersion }, 'Importing framework from provided JSON')
      const normalized = stripOpenCaseExtensions(normalizeCfPackageData(cfPackage))
      // With no import endpoint, fall back to the source the document itself points at.
      const provenanceUri = (sourcePackageUri ?? endpointUrl ?? deriveSourcePackageURI(normalized.CFDocument) ?? '').trim()
      sourceCFPackage = {
        ...normalized,
        CFDocument: injectSourceProvenance(normalized.CFDocument, provenanceUri || undefined, documentFlags)
      }
    }

    // Use CFPackage format directly (matches API response format)
    let payload = {
      CFDocument: sourceCFPackage.CFDocument,
      CFItems: sourceCFPackage.CFItems ?? [],
      CFAssociations: sourceCFPackage.CFAssociations ?? [],
      CFRubrics: sourceCFPackage.CFRubrics ?? [],
      CFDefinitions: sourceCFPackage.CFDefinitions ?? null,
      extensions: sourceCFPackage.extensions
    }

    // Convert numeric values to strings where the save schema requires strings.
    const packageSchemaName = caseVersion === '1.1' ? 'case-v1p1-cfpackage' : 'case-v1p0-cfpackage'
    const coercedPaths = coerceMistypedStrings(this.validator, packageSchemaName, payload)
    if (coercedPaths.length > 0) {
      logger.info({ tenantId, caseVersion, coercedPaths }, 'Coerced numeric values to strings during import')
    }

    // Collect validation warnings (non-fatal) instead of hard failing
    const validationWarnings: string[] = []

    // Validate against JSON schema if validator is provided
    if (validateSchema && this.validator && schemaName) {
      logger.info({ schemaName }, 'Validating framework against schema')
      try {
        this.validator.validate(schemaName, payload)
      } catch (error: any) {
        logger.warn({ error: error.message, details: error.details }, 'Schema validation produced warnings during import')
        validationWarnings.push(error.message)
        // Continue with import — validation issues are reported as warnings
      }
    }

    // Keep publisher identities for read-only remote references and cache refreshes.
    if (documentFlags?.readOnly !== true) {
      const { bundle } = mintForkedIdentifiers(payload, tenantId, caseVersion)
      payload = { ...payload, ...bundle }
    }

    // Local identities are already set. Cache identities must stay unchanged.
    const preserveUris = { preserveUris: true }
    const document = CFDocument.fromRaw(tenantId, caseVersion, payload.CFDocument, preserveUris)
    const docId = document.sourcedId
    const docJSON = document.toJSON()
    const docURI = docJSON.uri
    const items = (payload.CFItems ?? []).map(i => CFItem.fromRaw(tenantId, caseVersion, i, docId, docURI, preserveUris))
    const associations = (payload.CFAssociations ?? []).map(a =>
      CFAssociation.fromRaw(tenantId, caseVersion, a, { ...preserveUris, documentIdentifiers: [docId] })
    )
    const rubrics = (payload.CFRubrics ?? []).map(r =>
      CFRubric.fromRaw(tenantId, caseVersion, r, preserveUris)
    )
    const definitions = payload.CFDefinitions ?? null

    const pkg = new CFPackage({ document, items, associations, rubrics, definitions, extensions: payload.extensions })

    // Every new document gets a storage key that's independent of any
    // CASE identifier from the moment it's created — never inferred from
    // the (possibly foreign, possibly reused-on-a-later-re-import)
    // sourcedId. This is what lets a fork reassign the document's public
    // identifier later without colliding with a future re-import of the
    // same original source under its original identifier. A cache refresh
    // passes the cached document's key so the new version replaces it.
    const storageKey = existingStorageKey ?? randomUUID()
    await this.pkgRepo.saveNewVersion(tenantId, caseVersion, pkg, storageKey)

    logger.info(
      { tenantId, caseVersion, docId: document.sourcedId, warnings: validationWarnings.length },
      'Successfully imported framework'
    )

    return {
      docId: document.sourcedId,
      version: 1,
      validationWarnings: validationWarnings.length > 0 ? validationWarnings : undefined
    }
  }
}
