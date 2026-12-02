import { useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/ui/shared/components/ui/button'
import { useEditor } from '@/ui/editor/state/EditorContext'
import type { Framework } from '@/domain/framework/model/types'
import type { HomeFramework } from '@/ui/home/frameworkStore'
import { applyInlineAlignmentEdits } from '@/domain/framework/inlineAlignmentEdits'
import {
  ITEM_ASSOCIATION_TYPES,
  hasItemAssociation,
  itemAssociationTypesFor,
  supportsNonCaseTargets,
  isNonCaseTargetType,
  itemAssociationsOf,
  newItemAssociation,
  type AssociationDestination,
  type ItemAssociation,
} from '@/domain/framework/itemAssociations'
import SidebarSection from './SidebarSection'

/** What the item panel needs to show and edit an item's associations. */
export type ItemAssociationsSupport = {
  /** The framework as loaded; this session's association edits are applied on top. */
  loadedFramework?: Framework
  /** Frameworks loaded in this session, for destinations in another framework. */
  availableFrameworks?: HomeFramework[]
  /** Frameworks on the server that aren't loaded yet. */
  serverFrameworks?: Array<{ id: string; title: string }>
  onLoadTargetFramework?: (id: string) => Promise<void>
  readOnly?: boolean
}

type Props = ItemAssociationsSupport & {
  itemId: string
  accentColor?: string
}

type Scope = 'self' | 'otherFramework' | 'nonCase'

type ItemOption = { identifier: string; uri: string; code?: string; statement: string }

const INPUT_CLS = 'w-full rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-violet-700/40 focus-visible:outline-offset-2'
const KIND_CLS: Record<ItemAssociation['otherKind'], string> = {
  self: 'bg-teal-50 text-teal-800',
  otherFramework: 'bg-slate-100 text-slate-700',
  nonCase: 'bg-amber-50 text-amber-800',
}
const MAX_OPTIONS = 50

const typeLabel = (value: string) => ITEM_ASSOCIATION_TYPES.find((t) => t.value === value)?.label ?? value

function frameworkItemOptions(framework: Framework): ItemOption[] {
  return [...framework.items.values()].map((item) => {
    const md = (item.metadata ?? {}) as Record<string, unknown>
    return {
      identifier: String(item.id),
      uri: typeof md.caseUri === 'string' && md.caseUri ? md.caseUri : `urn:case:item:${String(item.id)}`,
      code: typeof md.humanCodingScheme === 'string' ? md.humanCodingScheme : undefined,
      statement: item.statement,
    }
  })
}

function matches(option: ItemOption, query: string): boolean {
  if (!query) return true
  const q = query.toLowerCase()
  return (option.code?.toLowerCase().includes(q) ?? false) || option.statement.toLowerCase().includes(q)
}

/**
 * An item's associations in the item panel: the ones it is the origin of (kept
 * with it, as CASE 1.1 stores an association in the document of its origin),
 * the ones other items of the framework have to it, and a form to add one to an
 * item of this framework, an item of another framework, or a non-CASE target.
 */
export default function ItemAssociationsSection({
  itemId, accentColor, loadedFramework, availableFrameworks = [], serverFrameworks = [], onLoadTargetFramework, readOnly,
}: Readonly<Props>) {
  const {
    cfItems,
    cfDocument,
    caseVersion,
    frameworkNodeId,
    inlineAlignmentEdits,
    addInlineAlignment,
    removeInlineAlignment,
    updateInlineAlignmentType,
    selectNode,
  } = useEditor()

  // With alignment frameworks, associations to items on this server (this framework's included) are
  // kept there and authored in the Tree View; only non-CASE targets are added here, and always inline.
  const storesInline = (cfDocument?.alignmentStorage ?? 'inline') === 'inline'
  const cfItemsById = useMemo(() => new Map(cfItems.map((i) => [i.identifier, i])), [cfItems])
  const editedFramework = useMemo(
    () => (loadedFramework ? applyInlineAlignmentEdits(loadedFramework, inlineAlignmentEdits) : undefined),
    [loadedFramework, inlineAlignmentEdits],
  )
  const { outgoing, incoming } = useMemo(
    () => (editedFramework ? itemAssociationsOf(editedFramework, itemId, (id) => cfItemsById.has(id)) : { outgoing: [], incoming: [] }),
    [editedFramework, itemId, cfItemsById],
  )

  const otherFrameworks = useMemo(() => {
    const loaded = availableFrameworks
      .filter((f) => f.id !== frameworkNodeId && f.cfDocument?.frameworkType !== 'Alignment')
      .map((f) => ({ id: f.id, title: f.cfDocument.title ?? f.id }))
    const loadedIds = new Set(availableFrameworks.map((f) => f.id))
    const notLoaded = serverFrameworks.filter((f) => f.id !== frameworkNodeId && !loadedIds.has(f.id))
    return [...loaded, ...notLoaded].sort((a, b) => a.title.localeCompare(b.title))
  }, [availableFrameworks, serverFrameworks, frameworkNodeId])

  // The framework that holds a destination, among the frameworks loaded in this session.
  const findInOtherFrameworks = (identifier: string) => {
    for (const f of availableFrameworks) {
      if (f.id === frameworkNodeId) continue
      const item = f.framework.items.get(identifier as Parameters<typeof f.framework.items.get>[0])
      if (item) return { frameworkTitle: f.cfDocument.title ?? f.id, item }
    }
    return null
  }

  // ── Add form ──
  const [chosenScope, setScope] = useState<Scope>('self')
  // A CASE 1.0 framework keeps to the 1.0 vocabulary: no isTranslationOf, and no non-CASE targets (targetType is 1.1).
  const associationTypes = itemAssociationTypesFor(caseVersion)
  const scopes: Array<[Scope, string]> = [
    ...(storesInline ? [['self', 'This framework'], ['otherFramework', 'Another framework']] as Array<[Scope, string]> : []),
    ...(supportsNonCaseTargets(caseVersion) ? [['nonCase', 'Non-CASE target']] as Array<[Scope, string]> : []),
  ]
  const scope: Scope = scopes.some(([value]) => value === chosenScope) ? chosenScope : (scopes[0]?.[0] ?? 'self')
  const [associationType, setAssociationType] = useState('isRelatedTo')
  const [query, setQuery] = useState('')
  const [pickedId, setPickedId] = useState<string | null>(null)
  const [otherFrameworkId, setOtherFrameworkId] = useState('')
  const [loadingFramework, setLoadingFramework] = useState(false)
  const [nonCase, setNonCase] = useState({ identifier: '', uri: '', title: '', targetType: '' })
  const [error, setError] = useState<string | null>(null)

  const scopeOptions = useMemo<ItemOption[]>(() => {
    if (scope === 'self') {
      return cfItems
        .filter((i) => i.identifier !== itemId)
        .map((i) => ({ identifier: i.identifier, uri: i.uri || `urn:case:item:${i.identifier}`, code: i.humanCodingScheme, statement: i.fullStatement }))
    }
    if (scope === 'otherFramework') {
      const f = availableFrameworks.find((x) => x.id === otherFrameworkId)
      return f ? frameworkItemOptions(f.framework) : []
    }
    return []
  }, [scope, cfItems, itemId, availableFrameworks, otherFrameworkId])

  const shownOptions = useMemo(() => scopeOptions.filter((o) => matches(o, query.trim())).slice(0, MAX_OPTIONS), [scopeOptions, query])
  const otherFrameworkLoaded = availableFrameworks.some((f) => f.id === otherFrameworkId)

  const resetForm = () => {
    setQuery('')
    setPickedId(null)
    setNonCase({ identifier: '', uri: '', title: '', targetType: '' })
    setError(null)
  }

  const changeScope = (next: Scope) => {
    setScope(next)
    resetForm()
  }

  const pickOtherFramework = async (id: string) => {
    setOtherFrameworkId(id)
    setPickedId(null)
    setError(null)
    if (!id || availableFrameworks.some((f) => f.id === id) || !onLoadTargetFramework) return
    setLoadingFramework(true)
    try {
      await onLoadTargetFramework(id)
    } catch {
      setError('That framework could not be loaded.')
    } finally {
      setLoadingFramework(false)
    }
  }

  const handleAdd = () => {
    if (!editedFramework) return
    let destination: AssociationDestination
    if (scope === 'nonCase') {
      const identifier = nonCase.identifier.trim()
      const uri = nonCase.uri.trim()
      const targetType = nonCase.targetType.trim()
      if (!identifier || !uri || !targetType) {
        setError('Enter an identifier, a URI and a target type.')
        return
      }
      if (!isNonCaseTargetType(targetType)) {
        setError('The target type starts with "ext:", for example ext:outcomes.')
        return
      }
      destination = { identifier, uri, title: nonCase.title.trim() || identifier, targetType }
    } else {
      const option = scopeOptions.find((o) => o.identifier === pickedId)
      if (!option) {
        setError('Choose a destination first.')
        return
      }
      destination = { identifier: option.identifier, uri: option.uri, title: option.code ?? option.statement }
    }

    if (hasItemAssociation(editedFramework, itemId, destination.identifier, associationType)) {
      setError('This item already has that association.')
      return
    }
    const origin = cfItemsById.get(itemId)
    addInlineAlignment(newItemAssociation({
      id: globalThis.crypto?.randomUUID?.() ?? `assoc-${Date.now()}`,
      fromItemId: itemId,
      originUri: origin?.uri || `urn:case:item:${itemId}`,
      associationType,
      destination,
    }))
    resetForm()
  }

  // ── Rendering ──
  const describe = (a: ItemAssociation) => {
    if (a.otherKind === 'self') {
      const item = cfItemsById.get(a.otherId)
      return { code: item?.humanCodingScheme, text: item ? item.fullStatement : (a.otherTitle ?? a.otherId), chip: 'This framework' }
    }
    if (a.otherKind === 'nonCase') {
      const text = a.otherTitle && a.otherTitle !== a.otherId ? a.otherTitle : (a.otherUri ?? '')
      return { code: a.otherId, text, chip: a.targetType ?? 'Non-CASE' }
    }
    const found = findInOtherFrameworks(a.otherId)
    const md = (found?.item.metadata ?? {}) as Record<string, unknown>
    return {
      code: typeof md.humanCodingScheme === 'string' ? md.humanCodingScheme : undefined,
      text: found?.item.statement ?? a.otherTitle ?? a.otherId,
      chip: found?.frameworkTitle ?? 'Other framework',
    }
  }

  const isEditable = (a: ItemAssociation) => !readOnly && (storesInline || a.otherKind !== 'otherFramework')

  const typeOptions = (current: string) => (
    <>
      {associationTypes.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
      {!associationTypes.some((t) => t.value === current) && <option value={current}>{typeLabel(current)}</option>}
    </>
  )

  return (
    <SidebarSection
      title="Associations"
      subtitle="Relations from this item, saved with the framework."
      accentColor={accentColor}
      defaultOpen
    >
      <div className="space-y-3 text-sm">
        <div>
          <div className="mb-1 text-xs font-medium text-slate-500">Outgoing</div>
          {outgoing.length === 0 ? (
            <p className="text-slate-500">No associations from this item yet.</p>
          ) : (
            <ul className="divide-y divide-black/5" aria-label="Outgoing associations">
              {outgoing.map((a) => {
                const d = describe(a)
                const editable = isEditable(a)
                return (
                  <li key={a.id} className="flex items-center gap-2 py-1.5">
                    {editable ? (
                      <select
                        className="w-[118px] shrink-0 rounded-md border border-black/10 bg-white px-1.5 py-1 text-xs"
                        value={a.associationType}
                        onChange={(e) => updateInlineAlignmentType(a.id, e.target.value)}
                        aria-label="Association type"
                      >
                        {typeOptions(a.associationType)}
                      </select>
                    ) : (
                      <span className="w-[118px] shrink-0 truncate text-xs text-slate-600">{typeLabel(a.associationType)}</span>
                    )}
                    <span className="min-w-0 flex-1 truncate" title={d.text}>
                      {d.code ? <><span className="font-mono text-xs text-slate-500">{d.code}</span>{' '}</> : null}
                      {d.text}
                    </span>
                    <span className={`max-w-[110px] shrink-0 truncate rounded-full px-2 py-0.5 text-[11px] font-medium ${KIND_CLS[a.otherKind]}`} title={d.chip}>
                      {d.chip}
                    </span>
                    {editable ? (
                      <button
                        type="button"
                        className="shrink-0 rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-600"
                        onClick={() => removeInlineAlignment(a.id)}
                        aria-label="Remove association"
                        title="Remove association"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
          {!storesInline ? (
            <p className="mt-1 text-xs text-slate-500">This framework keeps its associations to items on this server in alignment frameworks. Those are shown and added in the Tree View.</p>
          ) : null}
        </div>

        {incoming.length > 0 ? (
          <div>
            <div className="mb-1 text-xs font-medium text-slate-500">Incoming</div>
            <ul className="divide-y divide-black/5" aria-label="Incoming associations">
              {incoming.map((a) => {
                const d = describe(a)
                return (
                  <li key={a.id} className="flex items-center gap-2 py-1.5">
                    <span className="w-[118px] shrink-0 truncate text-xs text-slate-600">{typeLabel(a.associationType)}</span>
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left hover:underline"
                      onClick={() => selectNode(a.otherId)}
                      title={`Open ${d.text}`}
                    >
                      <span className="text-slate-500">from </span>
                      {d.code ? <><span className="font-mono text-xs text-slate-500">{d.code}</span>{' '}</> : null}
                      {d.text}
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        ) : null}

        {!readOnly && editedFramework && scopes.length > 0 ? (
          <div className="rounded-lg bg-white p-3 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
            <div className="mb-2 text-xs font-medium text-slate-500">Add association</div>
            <div className="mb-2 flex flex-wrap gap-1 rounded-lg bg-slate-100 p-0.5 text-xs" role="tablist" aria-label="Destination">
              {scopes.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={scope === value}
                  className={`flex-1 rounded-md px-2 py-1 ${scope === value ? 'bg-white font-medium text-slate-900 shadow-sm' : 'text-slate-600'}`}
                  onClick={() => changeScope(value)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="space-y-2">
              <select
                className={INPUT_CLS}
                value={associationType}
                onChange={(e) => setAssociationType(e.target.value)}
                aria-label="Association type for the new association"
              >
                {typeOptions(associationType)}
              </select>

              {scope === 'otherFramework' ? (
                <select
                  className={INPUT_CLS}
                  value={otherFrameworkId}
                  onChange={(e) => { void pickOtherFramework(e.target.value) }}
                  aria-label="Framework"
                >
                  <option value="">Choose a framework…</option>
                  {otherFrameworks.map((f) => <option key={f.id} value={f.id}>{f.title}</option>)}
                </select>
              ) : null}

              {scope === 'nonCase' ? (
                <div className="space-y-2">
                  <input className={INPUT_CLS} placeholder="Identifier, e.g. LO-3.1.2" value={nonCase.identifier} onChange={(e) => { setNonCase({ ...nonCase, identifier: e.target.value }); setError(null) }} aria-label="Identifier" />
                  <input className={`${INPUT_CLS} font-mono`} placeholder="https://goals.example.org/LO-3.1.2" value={nonCase.uri} onChange={(e) => { setNonCase({ ...nonCase, uri: e.target.value }); setError(null) }} aria-label="URI" />
                  <input className={INPUT_CLS} placeholder="Title (optional)" value={nonCase.title} onChange={(e) => setNonCase({ ...nonCase, title: e.target.value })} aria-label="Title" />
                  <input className={`${INPUT_CLS} font-mono`} placeholder="ext:outcomes" value={nonCase.targetType} onChange={(e) => { setNonCase({ ...nonCase, targetType: e.target.value }); setError(null) }} aria-label="Target type" />
                </div>
              ) : (scope === 'self' || otherFrameworkLoaded) ? (
                <div>
                  <input
                    className={INPUT_CLS}
                    placeholder="Search by code or statement"
                    value={query}
                    onChange={(e) => { setQuery(e.target.value); setError(null) }}
                    aria-label="Search items"
                  />
                  <ul className="mt-1 max-h-48 overflow-auto rounded-lg border border-black/10 bg-white" role="listbox" aria-label="Items">
                    {shownOptions.length === 0 ? (
                      <li className="px-2.5 py-1.5 text-slate-500">No matching items.</li>
                    ) : shownOptions.map((o) => (
                      <li key={o.identifier} role="option" aria-selected={pickedId === o.identifier}>
                        <button
                          type="button"
                          className={`block w-full truncate px-2.5 py-1.5 text-left ${pickedId === o.identifier ? 'bg-violet-50 text-violet-900' : 'hover:bg-slate-50'}`}
                          onClick={() => { setPickedId(o.identifier); setError(null) }}
                          title={o.statement}
                        >
                          {o.code ? <><span className="font-mono text-xs text-slate-500">{o.code}</span>{' '}</> : null}
                          {o.statement}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : loadingFramework ? (
                <p className="text-slate-500">Loading framework…</p>
              ) : null}

              {error ? <p className="text-sm text-red-700">{error}</p> : null}
              <div className="flex justify-end">
                <Button size="xs" onClick={handleAdd}>Add association</Button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </SidebarSection>
  )
}
