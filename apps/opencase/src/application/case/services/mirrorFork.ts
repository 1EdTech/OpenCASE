import { randomUUID } from 'node:crypto'
import type { CaseVersion, TenantId } from '../../../domain/case/value-objects/Identifiers'
import { type LinkData, LinkDataHelper, UrnCaseUriHelper } from '../../../domain/case/value-objects/LinkData'
import { DEFAULT_LICENSES } from '../../../domain/case/seed/defaultLicenses'
import { DEFAULT_ASSOCIATION_GROUPINGS, DEFAULT_CONCEPTS, DEFAULT_ITEM_TYPES, DEFAULT_SUBJECTS } from '../../../domain/case/seed/defaultDefinitions'

export interface RawComparableBundle {
  CFDocument: any
  CFItems?: any[]
  CFAssociations?: any[]
  CFRubrics?: any[]
  CFDefinitions?: any
}

type DefinitionCategory = 'CFLicenses' | 'CFItemTypes' | 'CFSubjects' | 'CFConcepts' | 'CFAssociationGroupings'

/** OpenCASE's own definitions have the same identifiers on every OpenCASE server, so a fork keeps them. */
const SEED_DEFINITION_IDS = new Set(
  [...DEFAULT_LICENSES, ...DEFAULT_ITEM_TYPES, ...DEFAULT_SUBJECTS, ...DEFAULT_CONCEPTS, ...DEFAULT_ASSOCIATION_GROUPINGS].map(d => d.identifier)
)

/** The fields besides identifier, uri, title and lastChangeDateTime that the CASE 1.1 schema requires on each definition. */
const REQUIRED_DEFINITION_FIELDS: Record<DefinitionCategory, (title: string) => Record<string, string>> = {
  CFLicenses: title => ({ licenseText: title }),
  CFItemTypes: title => ({ description: title, hierarchyCode: '1' }),
  CFSubjects: () => ({ hierarchyCode: '1' }),
  CFConcepts: () => ({ hierarchyCode: '1' }),
  CFAssociationGroupings: () => ({})
}
const DEFINITION_CATEGORIES = Object.keys(REQUIRED_DEFINITION_FIELDS) as DefinitionCategory[]

function basePath (caseVersion: CaseVersion): string {
  return caseVersion === '1.1' ? '/ims/case/v1p1' : '/ims/case/v1p0'
}

/**
 * Deep-clones a comparison bundle and strips fields that are never "framework
 * data" for fork-detection purposes:
 *  - `extensions['ext:opencase']` — OpenCASE's own mirror/fork provenance
 *    (sourcePackageURI/isModifiedFromSource/importedAt), or the frontend's
 *    canvas layout/notes/handles/edge-type/color-band. Never CASE source
 *    content.
 *  - `lastChangeDateTime` — stamped fresh by the frontend on every export
 *    (`frameworkToCfDocument`), so it always differs between two consecutive
 *    saves regardless of whether anything was actually edited.
 *  - `CFPackageURI` (CFDocument) / `CFDocumentURI` (CFItems, CFAssociations)
 *    — GET-only, spec-derived back-references (see
 *    `CreateFramework.preparePayloadForValidation`, which already treats them
 *    as "only present in GET responses but not allowed in POST requests").
 *    The frontend's exporter (`toCasePackage.ts`) always synthesizes a fresh
 *    placeholder `CFPackageURI` on every save rather than preserving a
 *    mirrored document's real (possibly foreign) one, so comparing it raw
 *    would false-positive a fork on literally every save of any mirrored
 *    framework, including a pure layout-only move.
 *  - `CFDefinitions` entirely — it's a "hydrated" convenience mirror of
 *    shared catalog entries (licenses, item types, subjects, concepts,
 *    association groupings) already referenced BY IDENTIFIER on
 *    CFDocument/CFItems/CFAssociations, which are otherwise compared in
 *    full. A genuine edit to which definition an item/document/association
 *    references shows up there (e.g. `CFItems[].CFItemTypeURI.identifier`
 *    changing) regardless of whether CFDefinitions is compared. But the
 *    *rendering* of a shared catalog entry (its uri, title, description) is
 *    tenant-wide state, not this framework's own data, and can legitimately
 *    differ between "as originally imported" (a mirror preserves the
 *    source's raw CFDefinitions blob verbatim forever) and "as currently
 *    reconstructed from the tenant's live catalog" (the frontend always
 *    rebuilds CFDefinitions fresh from editor state on every save) without
 *    anything about the framework itself having changed — e.g. a definition
 *    identifier that collides with one of OpenCASE's own seed defaults
 *    permanently keeps the seed's local uri in the tenant catalog (by
 *    design — see the FileFrameworkStore seed-ownership protection), so it
 *    will never again byte-match the foreign uri a mirror's own
 *    CFDefinitions preserved from its source. Comparing CFDefinitions raw
 *    forked on the very first save of any mirror that referenced such a
 *    definition, regardless of what the user actually edited.
 *  - The `title` of an association's `originNodeURI`/`destinationNodeURI`
 *    — a display label copied from the node it names, not part of the
 *    relationship. The frontend rebuilds it from the item on every save
 *    (e.g. a source's "MATH.313 Count on." comes back as "Count on."), so
 *    comparing it forked a mirror on its first save whatever was edited.
 *    Which nodes an association connects, and how, are still compared.
 * No other fields are excluded — remaining reference URIs on
 * CFDocument/CFItems/CFAssociations themselves (licenseURI, CFItemTypeURI,
 * etc.) are stable given the framework id and don't produce false positives.
 */
export function stripNonDataFields (bundle: RawComparableBundle): RawComparableBundle {
  const stripEntity = (entity: any): any => {
    if (!entity || typeof entity !== 'object') return entity
    const { extensions, lastChangeDateTime, CFPackageURI, CFDocumentURI, ...rest } = entity
    if (extensions && typeof extensions === 'object') {
      const { 'ext:opencase': _omit, ...restExtensions } = extensions
      if (Object.keys(restExtensions).length > 0) {
        rest.extensions = restExtensions
      }
    }
    return rest
  }

  const stripNodeTitles = (association: any): any => {
    if (!association || typeof association !== 'object') return association
    const withoutTitle = (node: any): any => {
      if (!node || typeof node !== 'object') return node
      const { title: _title, ...rest } = node
      return rest
    }
    return { ...association, originNodeURI: withoutTitle(association.originNodeURI), destinationNodeURI: withoutTitle(association.destinationNodeURI) }
  }

  return {
    CFDocument: stripEntity(bundle.CFDocument),
    CFItems: (bundle.CFItems ?? []).map(stripEntity),
    CFAssociations: (bundle.CFAssociations ?? []).map((a: any) => stripNodeTitles(stripEntity(a))),
    CFRubrics: (bundle.CFRubrics ?? []).map(stripEntity),
    CFDefinitions: null
  }
}

/**
 * Mints brand-new local identifiers/URIs for a raw CFPackage payload's
 * document, every item, every association, and every rubric — the fork
 * transition. Returns a new payload ready to be parsed with
 * `{ preserveUris: true }` (it's already fully local and self-consistent, so
 * no further URI rebasing should run against it).
 *
 * Each definition (CFDefinitions entries, and the licenseURI, CFItemTypeURI,
 * subjectURI, conceptKeywordsURI and CFAssociationGroupingURI references to
 * them) also gets a new identifier and a local URI, except OpenCASE's own seed
 * definitions, which only get a local URI. A definition that is referenced but
 * not in CFDefinitions is added to it, so that its local URI resolves.
 *
 * Association references to nodes in other frameworks are left unchanged.
 *
 * Also returns each old document and item identifier's new one, so callers
 * can update anything outside the package that refers to them.
 *
 * The document's own identifier changes here, but its storage location does
 * not — see FileCFPackageRepository.saveNewVersion's storageKey parameter.
 */
export function mintForkedIdentifiers (
  payload: RawComparableBundle,
  tenantId: TenantId,
  caseVersion: CaseVersion
): { bundle: RawComparableBundle, forkedIdentifiers: Record<string, string> } {
  const base = basePath(caseVersion)
  const cloned: RawComparableBundle = JSON.parse(JSON.stringify(payload))

  // Old identifier (item or document) -> newly-minted identifier.
  const nodeIdMap = new Map<string, string>()
  const sourceItemIdentifiersByUri = new Map<string, string>()

  const sourceIdentifier = (entity: any): string | undefined =>
    entity.identifier || entity.sourcedId || entity.id ||
    (typeof entity.uri === 'string' && UrnCaseUriHelper.isUrnCaseUri(entity.uri)
      ? UrnCaseUriHelper.parseUrnCaseUri(entity.uri)?.identifier
      : undefined)

  // Old definition identifier -> its local link, by category.
  const definitionLinks = new Map(DEFINITION_CATEGORIES.map(c => [c, new Map<string, LinkData>()]))
  const definitionLink = (link: any, category: DefinitionCategory): LinkData | undefined => {
    const rebased = LinkDataHelper.rebaseLinkData(link, caseVersion, category)
    if (!rebased || SEED_DEFINITION_IDS.has(rebased.identifier)) return rebased
    const links = definitionLinks.get(category)!
    let local = links.get(rebased.identifier)
    if (!local) {
      const newId = randomUUID()
      local = { title: rebased.title, identifier: newId, uri: `${base}/${category}/${newId}` }
      links.set(rebased.identifier, local)
    }
    return { ...local, title: rebased.title }
  }

  const oldDocId = sourceIdentifier(cloned.CFDocument)
  const newDocId = randomUUID()
  if (oldDocId) nodeIdMap.set(oldDocId, newDocId)

  cloned.CFDocument.sourcedId = newDocId
  cloned.CFDocument.identifier = newDocId
  cloned.CFDocument.uri = `${base}/CFDocuments/${newDocId}`
  const newDocUri = cloned.CFDocument.uri
  const newDocTitle = cloned.CFDocument.title ?? 'Document'

  if (cloned.CFDocument.licenseURI) {
    cloned.CFDocument.licenseURI = definitionLink(cloned.CFDocument.licenseURI, 'CFLicenses')
  }
  if (Array.isArray(cloned.CFDocument.subjectURI)) {
    cloned.CFDocument.subjectURI = cloned.CFDocument.subjectURI.map((s: any) => definitionLink(s, 'CFSubjects'))
  }

  for (const item of cloned.CFItems ?? []) {
    const oldItemId = sourceIdentifier(item)
    const newItemId = randomUUID()
    if (oldItemId) {
      nodeIdMap.set(oldItemId, newItemId)
      if (typeof item.uri === 'string') sourceItemIdentifiersByUri.set(item.uri, oldItemId)
    }
    item.sourcedId = newItemId
    item.identifier = newItemId
    item.uri = `${base}/CFItems/${newItemId}`
    item.CFDocumentURI = { title: newDocTitle, identifier: newDocId, uri: newDocUri }
    if (item.CFItemTypeURI) {
      item.CFItemTypeURI = definitionLink(item.CFItemTypeURI, 'CFItemTypes')
    }
    if (item.conceptKeywordsURI) {
      item.conceptKeywordsURI = definitionLink(item.conceptKeywordsURI, 'CFConcepts')
    }
    if (item.licenseURI) {
      item.licenseURI = definitionLink(item.licenseURI, 'CFLicenses')
    }
    if (Array.isArray(item.subjectURI)) {
      item.subjectURI = item.subjectURI.map((s: any) => definitionLink(s, 'CFSubjects'))
    }
  }

  // A reference to a node in another framework keeps its identifier and URI:
  // only this framework is being forked.
  const resolveNode = (ref: any, label: string): { title: string, identifier: string, uri: string } => {
    if (oldDocId !== undefined && ref?.identifier === oldDocId) {
      return { title: ref?.title ?? newDocTitle, identifier: newDocId, uri: newDocUri }
    }
    const oldId = ref?.identifier as string | undefined
    if (!oldId) {
      throw new Error(`Fork failed: ${label} has no identifier`)
    }
    const newId = nodeIdMap.get(oldId)
    if (!newId) return ref
    return { title: ref?.title ?? newId, identifier: newId, uri: `${base}/CFItems/${newId}` }
  }

  for (const assoc of cloned.CFAssociations ?? []) {
    const oldAssocId = (assoc.sourcedId ?? assoc.identifier) as string | undefined
    const newAssocId = randomUUID()
    assoc.sourcedId = newAssocId
    assoc.identifier = newAssocId
    assoc.uri = `${base}/CFAssociations/${newAssocId}`
    assoc.originNodeURI = resolveNode(assoc.originNodeURI, `association '${oldAssocId ?? newAssocId}' originNodeURI`)
    assoc.destinationNodeURI = resolveNode(assoc.destinationNodeURI, `association '${oldAssocId ?? newAssocId}' destinationNodeURI`)
    if (assoc.CFAssociationGroupingURI) {
      assoc.CFAssociationGroupingURI = definitionLink(assoc.CFAssociationGroupingURI, 'CFAssociationGroupings')
    }
  }

  for (const rubric of cloned.CFRubrics ?? []) {
    const newRubricId = randomUUID()
    rubric.identifier = newRubricId
    rubric.sourcedId = newRubricId
    rubric.uri = `${base}/CFRubrics/${newRubricId}`

    // Embedded children resolve through the local rubric endpoint.
    for (const criterion of rubric.CFRubricCriteria ?? rubric.criteria ?? []) {
      const newCriterionId = randomUUID()
      criterion.identifier = newCriterionId
      criterion.uri = `${rubric.uri}#${newCriterionId}`
      if ('sourcedId' in criterion) criterion.sourcedId = newCriterionId
      if ('id' in criterion) criterion.id = newCriterionId
      if ('rubricId' in criterion) criterion.rubricId = newRubricId
      // Match URI-only links to declared source items. Do not guess from a URL suffix.
      if (criterion.CFItemURI) {
        const link = typeof criterion.CFItemURI === 'string' ? { uri: criterion.CFItemURI } : criterion.CFItemURI
        const urn = typeof link.uri === 'string' ? UrnCaseUriHelper.parseUrnCaseUri(link.uri) : null
        const oldItemId = link.identifier ?? sourceItemIdentifiersByUri.get(link.uri) ?? (urn?.type === 'item' ? urn.identifier : undefined)
        if (oldItemId && nodeIdMap.has(oldItemId)) {
          criterion.CFItemURI = resolveNode({ ...link, identifier: oldItemId }, 'rubric criterion CFItemURI')
        }
      }

      for (const level of criterion.CFRubricCriterionLevels ?? []) {
        const newLevelId = randomUUID()
        level.identifier = newLevelId
        level.uri = `${rubric.uri}#${newLevelId}`
        if ('sourcedId' in level) level.sourcedId = newLevelId
        if ('id' in level) level.id = newLevelId
        if ('rubricCriterionId' in level) level.rubricCriterionId = newCriterionId
      }
    }
  }

  const definitions: any = cloned.CFDefinitions ?? {}
  for (const category of DEFINITION_CATEGORIES) {
    // Entries that are not objects are dropped, as sanitizeCFDefinitions does.
    const entries: any[] = Array.isArray(definitions[category]) ? definitions[category].filter((e: unknown) => e && typeof e === 'object') : []
    for (const entry of entries) {
      const link = definitionLink(entry, category)
      if (link) Object.assign(entry, { identifier: link.identifier, uri: link.uri })
    }
    const present = new Set(entries.map(e => e.identifier))
    for (const link of definitionLinks.get(category)!.values()) {
      if (present.has(link.identifier)) continue
      entries.push({ ...link, lastChangeDateTime: new Date().toISOString(), ...REQUIRED_DEFINITION_FIELDS[category](link.title) })
    }
    if (entries.length > 0) definitions[category] = entries
  }
  if (Object.keys(definitions).length > 0) cloned.CFDefinitions = definitions

  return { bundle: cloned, forkedIdentifiers: Object.fromEntries(nodeIdMap) }
}
