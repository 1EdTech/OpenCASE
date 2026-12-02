import type { Association, AssociationType, Framework } from '@/domain/framework/model/types'
import type { AssociationId, ItemId } from '@/domain/shared/types'
import type { IsOwnItem } from '@/domain/framework/externalAlignments'

const HIERARCHICAL_TYPES = new Set(['isChildOf', 'isPartOf'])

/**
 * Association types an author can pick for a relation from an item. The CASE
 * vocabulary without the hierarchical types, which the tree itself expresses.
 * CASE 1.0 and 1.1 share these names; 1.1 adds `isTranslationOf`.
 */
export const ITEM_ASSOCIATION_TYPES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'isRelatedTo', label: 'Is Related To' },
  { value: 'exactMatchOf', label: 'Exact Match Of' },
  { value: 'isPeerOf', label: 'Is Peer Of' },
  { value: 'precedes', label: 'Precedes' },
  { value: 'replacedBy', label: 'Replaced By' },
  { value: 'exemplar', label: 'Exemplar' },
  { value: 'hasSkillLevel', label: 'Has Skill Level' },
  { value: 'isTranslationOf', label: 'Is Translation Of' },
]

/** `isTranslationOf` was added in CASE 1.1; a CASE 1.0 framework can't use it. */
const CASE_1P1_ONLY_TYPES = new Set(['isTranslationOf'])

/** The association types an author can pick in a framework of the given CASE version. */
export function itemAssociationTypesFor(caseVersion: string | undefined): ReadonlyArray<{ value: string; label: string }> {
  return caseVersion === '1.0' ? ITEM_ASSOCIATION_TYPES.filter((t) => !CASE_1P1_ONLY_TYPES.has(t.value)) : ITEM_ASSOCIATION_TYPES
}

/** Non-CASE targets need `targetType`, a CASE 1.1 field. */
export function supportsNonCaseTargets(caseVersion: string | undefined): boolean {
  return caseVersion !== '1.0'
}

/** CASE 1.1 `targetType` of a non-CASE node: `ext:` followed by a name. */
const NON_CASE_TARGET_TYPE = /^ext:[A-Za-z0-9._|-]+$/

export function isNonCaseTargetType(value: string): boolean {
  return NON_CASE_TARGET_TYPE.test(value)
}

/** Where the other end of an item's association is. */
export type AssociationEndKind = 'self' | 'otherFramework' | 'nonCase'

/** One of an item's associations, seen from the item. */
export type ItemAssociation = {
  id: string
  associationType: string
  /** The other end: the destination of an outgoing association, the origin of an incoming one. */
  otherId: string
  otherUri?: string
  /** Title stored on the association for the other end. */
  otherTitle?: string
  otherKind: AssociationEndKind
  /** CASE 1.1 targetType of a non-CASE destination. */
  targetType?: string
}

/**
 * An item's non-hierarchical associations in its framework: the ones it is the
 * origin of, which are stored with it and edited from it, and the ones from
 * other items of the framework that point at it.
 */
export function itemAssociationsOf(
  framework: Framework,
  itemId: string,
  isOwnItem: IsOwnItem = (id) => framework.items.has(id as ItemId),
): { outgoing: ItemAssociation[]; incoming: ItemAssociation[] } {
  const frameworkId = String(framework.id)
  const outgoing: ItemAssociation[] = []
  const incoming: ItemAssociation[] = []
  for (const a of framework.associations.values()) {
    if (HIERARCHICAL_TYPES.has(a.associationType)) continue
    const fromItemId = String(a.fromItemId)
    const toItemId = String(a.toItemId)
    if (fromItemId === toItemId) continue
    const md = a.metadata ?? {}

    if (fromItemId === itemId && toItemId !== frameworkId) {
      const targetType = md.destinationTargetType
      const isNonCase = Boolean(targetType) && targetType !== 'CASE'
      outgoing.push({
        id: String(a.id),
        associationType: a.associationType,
        otherId: toItemId,
        otherUri: md.destinationUri,
        otherTitle: md.destinationTitle,
        otherKind: isNonCase ? 'nonCase' : isOwnItem(toItemId) ? 'self' : 'otherFramework',
        ...(isNonCase ? { targetType } : {}),
      })
    } else if (toItemId === itemId && isOwnItem(fromItemId)) {
      incoming.push({
        id: String(a.id),
        associationType: a.associationType,
        otherId: fromItemId,
        otherUri: md.originUri,
        otherTitle: md.originTitle,
        otherKind: 'self',
      })
    }
  }
  return { outgoing, incoming }
}

/**
 * How many non-hierarchical associations each of the framework's items takes
 * part in, at either end: the ones it starts and the ones from its other items
 * that point at it. Links to its own CFDocument don't count.
 */
export function associationCountsByItem(
  framework: Framework,
  isOwnItem: IsOwnItem = (id) => framework.items.has(id as ItemId),
): Map<string, number> {
  const frameworkId = String(framework.id)
  const counts = new Map<string, number>()
  const add = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1)
  for (const a of framework.associations.values()) {
    if (HIERARCHICAL_TYPES.has(a.associationType)) continue
    const fromItemId = String(a.fromItemId)
    const toItemId = String(a.toItemId)
    if (fromItemId === toItemId || toItemId === frameworkId) continue
    if (isOwnItem(fromItemId)) add(fromItemId)
    if (isOwnItem(toItemId)) add(toItemId)
  }
  return counts
}

/** True if the item already has this association to this destination. */
export function hasItemAssociation(
  framework: Framework,
  fromItemId: string,
  toItemId: string,
  associationType: string,
): boolean {
  for (const a of framework.associations.values()) {
    if (String(a.fromItemId) === fromItemId && String(a.toItemId) === toItemId && a.associationType === associationType) return true
  }
  return false
}

/** The node an author picked as the destination of a new association. */
export type AssociationDestination = {
  identifier: string
  uri: string
  title?: string
  /** CASE 1.1 targetType; left out for CASE items. */
  targetType?: string
}

/** A new association from one of the framework's items, as it's stored in the framework. */
export function newItemAssociation(params: {
  id: string
  fromItemId: string
  originUri: string
  associationType: string
  destination: AssociationDestination
}): Association {
  const { id, fromItemId, originUri, associationType, destination } = params
  return {
    id: id as AssociationId,
    fromItemId: fromItemId as ItemId,
    toItemId: destination.identifier as ItemId,
    associationType: associationType as AssociationType,
    metadata: {
      originUri,
      destinationUri: destination.uri,
      ...(destination.title ? { destinationTitle: destination.title.slice(0, 200) } : {}),
      ...(destination.targetType ? { destinationTargetType: destination.targetType } : {}),
    },
  }
}
