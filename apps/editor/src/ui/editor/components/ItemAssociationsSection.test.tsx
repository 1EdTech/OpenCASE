import { describe, it, expect } from 'vitest'
import '@testing-library/jest-dom'
import { render, screen, fireEvent, within } from '@testing-library/react'
import ItemAssociationsSection from './ItemAssociationsSection'
import { EditorProvider } from '@/ui/editor/state/EditorContext'
import { toEditorGraph } from '@/ui/editor/state/mapping/toEditorGraph'
import type { Association, Framework, Item } from '@/domain/framework/model/types'
import type { AssociationId, FrameworkId, ItemId } from '@/domain/shared/types'

const item = (id: string, code: string, statement: string): Item => ({
  id: id as ItemId,
  statement,
  metadata: { humanCodingScheme: code, caseUri: `https://case.example/ims/case/v1p1/CFItems/${id}` },
})
const assoc = (id: string, from: string, to: string, associationType: Association['associationType']): Association => ({
  id: id as AssociationId,
  fromItemId: from as ItemId,
  toItemId: to as ItemId,
  associationType,
})

function makeFramework(alignmentStorage?: 'inline' | 'alignmentFramework'): Framework {
  const items = [
    item('item-1', 'S1.1', 'Describe states of matter'),
    item('item-2', 'S1.2', 'Explain changes of state'),
    item('item-3', 'S2.1', 'Identify energy sources'),
  ]
  return {
    id: 'doc-1' as FrameworkId,
    metadata: { title: 'Example Science Framework', alignmentStorage },
    items: new Map(items.map((i) => [i.id, i])),
    associations: new Map([
      assoc('root-1', 'item-1', 'doc-1', 'isChildOf'),
      assoc('root-2', 'item-2', 'doc-1', 'isChildOf'),
      assoc('root-3', 'item-3', 'doc-1', 'isChildOf'),
      assoc('a-1', 'item-1', 'item-2', 'precedes'),
      assoc('a-2', 'item-3', 'item-1', 'isRelatedTo'),
    ].map((a) => [a.id, a])),
    status: 'Published',
  }
}

function renderSection(readOnly = false, alignmentStorage?: 'inline' | 'alignmentFramework', caseVersion: '1.0' | '1.1' = '1.1') {
  const framework = makeFramework(alignmentStorage)
  return render(
    <EditorProvider initialGraph={toEditorGraph({ framework })} graphKey="doc-1" caseVersion={caseVersion}>
      <ItemAssociationsSection itemId="item-1" loadedFramework={framework} readOnly={readOnly} />
    </EditorProvider>,
  )
}

const outgoing = () => screen.getByRole('list', { name: 'Outgoing associations' })

describe('ItemAssociationsSection', () => {
  it('lists the item\'s associations within the framework, outgoing and incoming', () => {
    renderSection()

    const row = within(outgoing()).getByText('Explain changes of state').closest('li')!
    expect(within(row).getByLabelText('Association type')).toHaveValue('precedes')
    expect(within(row).getByText('This framework')).toBeInTheDocument()

    const incoming = screen.getByRole('list', { name: 'Incoming associations' })
    expect(within(incoming).getByText('Identify energy sources')).toBeInTheDocument()
  })

  it('adds an association to another item of the framework, once', () => {
    renderSection()

    fireEvent.change(screen.getByLabelText('Association type for the new association'), { target: { value: 'isPeerOf' } })
    fireEvent.change(screen.getByLabelText('Search items'), { target: { value: 'energy' } })
    fireEvent.click(within(screen.getByRole('listbox', { name: 'Items' })).getByText('Identify energy sources'))
    fireEvent.click(screen.getByRole('button', { name: 'Add association' }))

    const row = within(outgoing()).getByText('Identify energy sources').closest('li')!
    expect(within(row).getByLabelText('Association type')).toHaveValue('isPeerOf')

    fireEvent.change(screen.getByLabelText('Association type for the new association'), { target: { value: 'isPeerOf' } })
    fireEvent.change(screen.getByLabelText('Search items'), { target: { value: 'energy' } })
    fireEvent.click(within(screen.getByRole('listbox', { name: 'Items' })).getByText('Identify energy sources'))
    fireEvent.click(screen.getByRole('button', { name: 'Add association' }))
    expect(screen.getByText('This item already has that association.')).toBeInTheDocument()
  })

  it('adds a non-CASE target once its target type follows the CASE 1.1 pattern', () => {
    renderSection()

    fireEvent.click(screen.getByRole('tab', { name: 'Non-CASE target' }))
    fireEvent.change(screen.getByLabelText('Identifier'), { target: { value: 'LO-3.1.2' } })
    fireEvent.change(screen.getByLabelText('URI'), { target: { value: 'https://goals.example.org/LO-3.1.2' } })
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Learning outcome 3.1.2' } })
    fireEvent.change(screen.getByLabelText('Target type'), { target: { value: 'outcomes' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add association' }))
    expect(screen.getByText(/The target type starts with "ext:"/)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Target type'), { target: { value: 'ext:outcomes' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add association' }))

    const row = within(outgoing()).getByText('Learning outcome 3.1.2').closest('li')!
    expect(within(row).getByText('LO-3.1.2')).toBeInTheDocument()
    expect(within(row).getByText('ext:outcomes')).toBeInTheDocument()
  })

  it('removes an association', () => {
    renderSection()

    const row = within(outgoing()).getByText('Explain changes of state').closest('li')!
    fireEvent.click(within(row).getByRole('button', { name: 'Remove association' }))

    expect(screen.queryByRole('list', { name: 'Outgoing associations' })).not.toBeInTheDocument()
    expect(screen.getByText('No associations from this item yet.')).toBeInTheDocument()
  })

  it('with alignment frameworks, adds only non-CASE targets and keeps self alignments editable', () => {
    renderSection(false, 'alignmentFramework')

    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Non-CASE target'])
    expect(screen.getByLabelText('Identifier')).toBeInTheDocument()
    expect(screen.getByText(/Those are shown and added in the Tree View/)).toBeInTheDocument()
    const row = within(outgoing()).getByText('Explain changes of state').closest('li')!
    expect(within(row).getByRole('button', { name: 'Remove association' })).toBeInTheDocument()
  })

  it('keeps a CASE 1.0 framework to the 1.0 vocabulary', () => {
    renderSection(false, undefined, '1.0')

    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['This framework', 'Another framework'])
    const types = within(screen.getByLabelText('Association type for the new association')).getAllByRole('option').map((o) => o.textContent)
    expect(types).toContain('Replaced By')
    expect(types).not.toContain('Is Translation Of')
  })

  it('only shows associations for a read-only framework', () => {
    renderSection(true)

    expect(within(outgoing()).getByText('Explain changes of state')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove association' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add association' })).not.toBeInTheDocument()
  })
})
