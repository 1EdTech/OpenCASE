import { describe, it, expect } from 'vitest'
import {
  associationCountsByItem,
  hasItemAssociation,
  isNonCaseTargetType,
  itemAssociationsOf,
  itemAssociationTypesFor,
  newItemAssociation,
  supportsNonCaseTargets,
} from './itemAssociations'
import type { Association, Framework, Item } from '@/domain/framework/model/types'
import type { AssociationId, FrameworkId, ItemId } from '@/domain/shared/types'

const item = (id: string): Item => ({ id: id as ItemId, statement: id })
const assoc = (id: string, from: string, to: string, associationType: Association['associationType'] = 'isRelatedTo', metadata?: Association['metadata']): Association => ({
  id: id as AssociationId,
  fromItemId: from as ItemId,
  toItemId: to as ItemId,
  associationType,
  metadata,
})
const framework = (associations: Association[]): Framework => ({
  id: 'doc-1' as FrameworkId,
  metadata: { title: 'Doc' },
  items: new Map([item('item-1'), item('item-2'), item('item-3')].map((i) => [i.id, i])),
  associations: new Map(associations.map((a) => [a.id, a])),
  status: 'Published',
})

describe('itemAssociationsOf', () => {
  it('splits an item\'s associations into outgoing and incoming, with where the other end is', () => {
    const fw = framework([
      assoc('self', 'item-1', 'item-2', 'precedes'),
      assoc('other', 'item-1', 'other-item', 'exactMatchOf', { destinationUri: 'https://case.example/CFItems/other-item', destinationTitle: 'Other' }),
      assoc('non-case', 'item-1', 'LO-3.1', 'isRelatedTo', { destinationUri: 'https://goals.example.org/LO-3.1', destinationTargetType: 'ext:outcomes' }),
      assoc('in', 'item-3', 'item-1', 'isRelatedTo', { originTitle: 'Item 3' }),
    ])

    const { outgoing, incoming } = itemAssociationsOf(fw, 'item-1')

    expect(outgoing).toEqual([
      { id: 'self', associationType: 'precedes', otherId: 'item-2', otherUri: undefined, otherTitle: undefined, otherKind: 'self' },
      { id: 'other', associationType: 'exactMatchOf', otherId: 'other-item', otherUri: 'https://case.example/CFItems/other-item', otherTitle: 'Other', otherKind: 'otherFramework' },
      { id: 'non-case', associationType: 'isRelatedTo', otherId: 'LO-3.1', otherUri: 'https://goals.example.org/LO-3.1', otherTitle: undefined, otherKind: 'nonCase', targetType: 'ext:outcomes' },
    ])
    expect(incoming).toEqual([
      { id: 'in', associationType: 'isRelatedTo', otherId: 'item-3', otherUri: undefined, otherTitle: 'Item 3', otherKind: 'self' },
    ])
  })

  it('leaves out hierarchy, links to its own CFDocument and incoming links from outside the framework', () => {
    const fw = framework([
      assoc('child', 'item-1', 'item-2', 'isChildOf'),
      assoc('part', 'item-1', 'item-3', 'isPartOf'),
      assoc('root', 'item-1', 'doc-1', 'exactMatchOf'),
      assoc('from-outside', 'other-item', 'item-1'),
    ])

    expect(itemAssociationsOf(fw, 'item-1')).toEqual({ outgoing: [], incoming: [] })
  })

  it('counts items the caller says are the framework\'s own (e.g. added in the editor) as self', () => {
    const fw = framework([assoc('a-1', 'item-1', 'new-item')])

    const { outgoing } = itemAssociationsOf(fw, 'item-1', (id) => id === 'new-item' || fw.items.has(id as ItemId))
    expect(outgoing.map((a) => a.otherKind)).toEqual(['self'])
  })
})

describe('associationCountsByItem', () => {
  it('counts each association at both ends that are items of the framework', () => {
    const fw = framework([
      assoc('self', 'item-1', 'item-2', 'precedes'),
      assoc('other', 'item-1', 'other-item', 'exactMatchOf'),
      assoc('non-case', 'item-3', 'LO-3.1', 'isRelatedTo', { destinationTargetType: 'ext:outcomes' }),
      assoc('child', 'item-2', 'item-1', 'isChildOf'),
      assoc('root', 'item-1', 'doc-1', 'isChildOf'),
      assoc('to-doc', 'item-3', 'doc-1', 'exactMatchOf'),
    ])

    expect(Object.fromEntries(associationCountsByItem(fw))).toEqual({ 'item-1': 2, 'item-2': 1, 'item-3': 1 })
  })
})

describe('hasItemAssociation', () => {
  it('matches origin, destination and type', () => {
    const fw = framework([assoc('a-1', 'item-1', 'item-2', 'precedes')])

    expect(hasItemAssociation(fw, 'item-1', 'item-2', 'precedes')).toBe(true)
    expect(hasItemAssociation(fw, 'item-1', 'item-2', 'isRelatedTo')).toBe(false)
    expect(hasItemAssociation(fw, 'item-2', 'item-1', 'precedes')).toBe(false)
  })
})

describe('newItemAssociation', () => {
  it('stores the node URIs, title and a non-CASE targetType', () => {
    const a = newItemAssociation({
      id: 'a-1',
      fromItemId: 'item-1',
      originUri: 'https://case.example/CFItems/item-1',
      associationType: 'isRelatedTo',
      destination: { identifier: 'LO-3.1', uri: 'https://goals.example.org/LO-3.1', title: 'Learning outcome 3.1', targetType: 'ext:outcomes' },
    })

    expect(a).toEqual({
      id: 'a-1',
      fromItemId: 'item-1',
      toItemId: 'LO-3.1',
      associationType: 'isRelatedTo',
      metadata: {
        originUri: 'https://case.example/CFItems/item-1',
        destinationUri: 'https://goals.example.org/LO-3.1',
        destinationTitle: 'Learning outcome 3.1',
        destinationTargetType: 'ext:outcomes',
      },
    })
  })

  it('leaves out title and targetType when there are none', () => {
    const a = newItemAssociation({
      id: 'a-1',
      fromItemId: 'item-1',
      originUri: 'urn:case:item:item-1',
      associationType: 'precedes',
      destination: { identifier: 'item-2', uri: 'urn:case:item:item-2' },
    })

    expect(a.metadata).toEqual({ originUri: 'urn:case:item:item-1', destinationUri: 'urn:case:item:item-2' })
  })
})

describe('CASE version', () => {
  it('offers isTranslationOf and non-CASE targets only from CASE 1.1', () => {
    const values = (v: string) => itemAssociationTypesFor(v).map((t) => t.value)

    expect(values('1.0')).toEqual(['isRelatedTo', 'exactMatchOf', 'isPeerOf', 'precedes', 'replacedBy', 'exemplar', 'hasSkillLevel'])
    expect(values('1.1')).toContain('isTranslationOf')
    expect(values('unknown')).toContain('isTranslationOf')
    expect(supportsNonCaseTargets('1.0')).toBe(false)
    expect(supportsNonCaseTargets('1.1')).toBe(true)
  })
})

describe('isNonCaseTargetType', () => {
  it('follows the CASE 1.1 pattern for extended target types', () => {
    expect(isNonCaseTargetType('ext:outcomes')).toBe(true)
    expect(isNonCaseTargetType('ext:learning-goals.v2')).toBe(true)
    expect(isNonCaseTargetType('CASE')).toBe(false)
    expect(isNonCaseTargetType('ext:')).toBe(false)
    expect(isNonCaseTargetType('outcomes')).toBe(false)
  })
})
