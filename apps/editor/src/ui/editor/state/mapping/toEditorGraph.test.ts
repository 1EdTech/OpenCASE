import { describe, it, expect } from 'vitest'
import { fromEditorGraph } from './fromEditorGraph'
import { toEditorGraph } from './toEditorGraph'
import type { Framework, Item, Association } from '@/domain/framework/model/types'
import type { FrameworkId, ItemId, AssociationId } from '@/domain/shared/types'
import { FRAMEWORK_ROOT_ASSOCIATION_TYPE } from '@/ui/editor/state/graphTypes'

function makeItem(id: string, statement: string): Item {
  return {
    id: id as unknown as ItemId,
    statement,
    type: 'Competency',
    metadata: {
      CFItemType: 'Competency',
      caseUri: `urn:case:item:${id}`,
      lastChangeDateTime: '2026-02-14T00:00:00.000Z',
    },
  }
}

describe('toEditorGraph', () => {
  it('does not recreate framework root starts edges for connected parentless items', () => {
    const fwId = 'fw-1'
    const itemA = makeItem('item-a', 'Item A')
    const itemB = makeItem('item-b', 'Item B')

    const assoc: Association = {
      id: 'assoc-1' as unknown as AssociationId,
      fromItemId: itemA.id,
      toItemId: itemB.id,
      // Non-hierarchical association (node is still "connected")
      associationType: 'isRelatedTo',
      metadata: {
        caseUri: 'urn:case:association:assoc-1',
        originUri: `urn:case:item:${String(itemA.id)}`,
        destinationUri: `urn:case:item:${String(itemB.id)}`,
      },
    }

    const framework: Framework = {
      id: fwId as unknown as FrameworkId,
      metadata: {
        title: 'Test Framework',
        creator: 'Test',
        caseUri: `urn:case:document:${fwId}`,
      },
      items: new Map([
        [itemA.id, itemA],
        [itemB.id, itemB],
      ]),
      associations: new Map([[assoc.id, assoc]]),
      status: 'Draft',
    }

    const graph = toEditorGraph({ framework })

    const startsEdges = graph.edges.filter((e) => e.data?.associationType === FRAMEWORK_ROOT_ASSOCIATION_TYPE)
    expect(startsEdges).toHaveLength(0)

    // The non-hierarchical edge should still be projected normally.
    expect(graph.edges.some((e) => e.id === String(assoc.id) && e.source === 'item-a' && e.target === 'item-b')).toBe(true)
  })

  it.each([
    ['unit', 'lesson'],
    ['lesson', 'unit'],
  ])('keeps isChildOf on the parent-child edge when the two items are also related (%s to %s)', (from, to) => {
    const assoc = (id: string, from: string, to: string, associationType: Association['associationType']): Association => ({
      id: id as AssociationId,
      fromItemId: from as ItemId,
      toItemId: to as ItemId,
      associationType,
    })
    const associations = [
      assoc('root', 'unit', 'fw-1', 'isChildOf'),
      assoc('child', 'lesson', 'unit', 'isChildOf'),
      assoc('related', from, to, 'isRelatedTo'),
    ]
    const framework: Framework = {
      id: 'fw-1' as FrameworkId,
      metadata: { title: 'Test Framework' },
      items: new Map([makeItem('unit', 'Unit'), makeItem('lesson', 'Lesson')].map((i) => [i.id, i])),
      associations: new Map(associations.map((a) => [a.id, a])),
      status: 'Draft',
    }

    const graph = toEditorGraph({ framework })
    const edge = graph.edges.find((e) => e.id === 'e_unit_lesson')
    expect(edge?.data?.associationType).toBe('isChildOf')

    // Saving after the reload keeps all three associations
    const saved = fromEditorGraph({ graph }).framework.associations
    expect(Array.from(saved.values(), (a) => `${a.id} ${a.associationType}`).sort()).toEqual([
      'child isChildOf',
      'related isRelatedTo',
      'root isChildOf',
    ])
  })
})
