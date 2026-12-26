import { describe, it, expect, beforeAll, vi } from 'vitest'
import '@testing-library/jest-dom'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import TreePanelView from './TreePanelView'
import { EditorProvider, useEditor } from '@/ui/editor/state/EditorContext'
import { toEditorGraph } from '@/ui/editor/state/mapping/toEditorGraph'
import { createHomeFrameworkFromDomain } from '@/ui/home/frameworkStore'
import type { Association, Framework, Item } from '@/domain/framework/model/types'
import type { AssociationId, FrameworkId, ItemId } from '@/domain/shared/types'

beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
})

const item = (id: string, code: string, statement: string): Item => ({ id: id as ItemId, statement, metadata: { humanCodingScheme: code } })
const assoc = (id: string, from: string, to: string, associationType: Association['associationType']): Association => ({
  id: id as AssociationId,
  fromItemId: from as ItemId,
  toItemId: to as ItemId,
  associationType,
})

function makeFramework(alignmentStorage?: 'inline' | 'alignmentFramework'): Framework {
  const items = [item('item-1', 'S1.1', 'Describe states of matter'), item('item-2', 'S1.2', 'Explain changes of state'), item('item-3', 'S2.1', 'Identify energy sources')]
  return {
    id: 'doc-1' as FrameworkId,
    metadata: { title: 'Example Science Framework', alignmentStorage },
    items: new Map(items.map((i) => [i.id, i])),
    associations: new Map([
      assoc('root-1', 'item-1', 'doc-1', 'isChildOf'),
      assoc('root-2', 'item-2', 'doc-1', 'isChildOf'),
      assoc('root-3', 'item-3', 'doc-1', 'isChildOf'),
      assoc('a-1', 'item-1', 'item-2', 'precedes'),
    ].map((a) => [a.id, a])),
    status: 'Published',
  }
}

/** Shows the inline alignment edits, so a test can see what a save would store in the framework. */
function InlineEdits() {
  const { inlineAlignmentEdits, selectedNodeId } = useEditor()
  return (
    <>
      <output data-testid="inline-added">{inlineAlignmentEdits.added.map((a) => `${a.fromItemId}>${a.toItemId}`).join(',')}</output>
      <output data-testid="selected">{selectedNodeId ?? ''}</output>
    </>
  )
}

function renderView(framework: Framework, onSaveAlignments = vi.fn()) {
  render(
    <EditorProvider initialGraph={toEditorGraph({ framework })} graphKey="doc-1">
      <TreePanelView availableFrameworks={[createHomeFrameworkFromDomain(framework)]} loadedFramework={framework} onSaveAlignments={onSaveAlignments} />
      <InlineEdits />
    </EditorProvider>,
  )
}

const selfTarget = () => screen.getByRole('button', { name: /\(this framework\)/ })

function dropOnRightPanel(fromItemId: string, toItemId: string) {
  const [, right] = document.querySelectorAll(`[data-item-id="${toItemId}"]`)
  const dataTransfer = { getData: () => fromItemId, setData: () => {}, dropEffect: 'copy', effectAllowed: 'copy' }
  fireEvent.dragOver(right, { dataTransfer })
  fireEvent.drop(right, { dataTransfer })
}

describe('TreePanelView — self alignments', () => {
  it('lists the framework as its own target when it has associations between its items', async () => {
    renderView(makeFramework())

    await waitFor(() => expect(selfTarget()).toBeInTheDocument())
    expect(selfTarget()).toHaveTextContent('1')
  })

  it('marks items that have associations and opens one from its marker', async () => {
    renderView(makeFramework())

    const markers = await screen.findAllByRole('button', { name: '1 association' })
    expect(markers).toHaveLength(2)
    fireEvent.click(markers[0])
    expect(screen.getByTestId('selected')).toHaveTextContent('item-1')
  })

  it('stores an association dropped onto the framework itself inline', async () => {
    const onSaveAlignments = vi.fn()
    renderView(makeFramework(), onSaveAlignments)

    await waitFor(() => expect(selfTarget()).toBeInTheDocument())
    fireEvent.click(selfTarget())
    dropOnRightPanel('item-3', 'item-1')

    expect(screen.getByTestId('inline-added')).toHaveTextContent('item-3>item-1')
    expect(selfTarget()).toHaveTextContent('2')
    expect(screen.queryByRole('button', { name: /save/i })).not.toBeInTheDocument()
  })

  it('keeps using an alignment document when the framework stores its alignments there', async () => {
    renderView(makeFramework('alignmentFramework'))

    await waitFor(() => expect(selfTarget()).toBeInTheDocument())
    fireEvent.click(selfTarget())
    dropOnRightPanel('item-3', 'item-1')

    expect(screen.getByTestId('inline-added')).toBeEmptyDOMElement()
    expect(screen.getByText('1 association — unsaved')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()
  })
})
