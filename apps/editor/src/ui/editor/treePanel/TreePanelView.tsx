import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, Plus, RefreshCw, X } from 'lucide-react'
import { useEditor } from '@/ui/editor/state/EditorContext'
import { buildFrameworkTree, type FrameworkEdgeRecord, type FrameworkTreeNode } from '@/domain/framework/treeDerivation'
import type { CFItem } from '@/domain/case/types'
import type { HomeFramework } from '@/ui/home/frameworkStore'
import type { Association, AssociationType, Framework } from '@/domain/framework/model/types'
import type { AssociationId, ItemId } from '@/domain/shared/types'
import { applyInlineAlignmentEdits } from '@/domain/framework/inlineAlignmentEdits'
import { associationCountsByItem } from '@/domain/framework/itemAssociations'
import { buildAlignmentFrameworkPackage } from '@/domain/framework/alignmentFrameworks'
import {
  externalAlignmentsOf,
  groupExternalAlignments,
  hostedLookupCandidates,
  isRemoteTargetId,
  selfAlignmentsOf,
  type ExternalAlignmentTarget,
  type HostedDocumentRef,
} from '@/domain/framework/externalAlignments'
import type { CaseApiClient } from '@/infrastructure/caseApi/CaseApiClient'
import type { CgeFrameworkSummary } from '@/infrastructure/caseApi/cgeTypes'
import FrameworkTreeList from './FrameworkTreeList'
import CgeTargetSearch from './CgeTargetSearch'
import { formatApiErrorMessage } from '@/infrastructure/caseApi/http'

// ── Types ─────────────────────────────────────────────────────────────────

type PendingAssociation = {
  id: string
  fromItemId: string
  toItemId: string
  toFrameworkId: string
  associationType: string
  /** Canonical URI of the origin item — preserved for correct serialization when external frameworks are involved */
  originUri: string
  /** Canonical URI of the destination item — preserved for correct serialization when external frameworks are involved */
  destinationUri: string
  /**
   * True for an inline external alignment — stored in this framework's own CFPackage, not in an
   * alignment document. Editable only when the framework stores its alignments inline; never
   * written to an alignment document.
   */
  inline?: boolean
}

// Module-scope stable reference (never recreated) — passed as a no-op
// onDragStart prop so it doesn't defeat FrameworkTreeItem's React.memo.

const ALIGNMENT_ASSOCIATION_TYPES: Array<{ value: string; label: string }> = [
  { value: 'exactMatchOf', label: 'Exact Match Of' },
  { value: 'isRelatedTo', label: 'Is Related To' },
  { value: 'isPeerOf', label: 'Is Peer Of' },
  { value: 'precedes', label: 'Precedes' },
  { value: 'replacedBy', label: 'Replaced By' },
]

type LineCoord = {
  id: string
  d: string
  midX: number
  midY: number
  /** True when one or both endpoints are ancestors (item is collapsed). Clicking expands to reveal items. */
  isDashed: boolean
}

type PopoverState = {
  itemId: string
  side: 'left' | 'right'
  x: number
  y: number
}

type AlignmentPreload = {
  docId: string
  associations: Array<{
    id: string
    fromItemId: string
    toItemId: string
    toFrameworkId: string
    associationType: string
    originUri: string
    destinationUri: string
  }>
}

type TargetEntry = {
  id: string
  alignmentDocId: string
  hasUnsavedChanges: boolean
}

type Props = {
  availableFrameworks?: HomeFramework[]
  /** Server-side frameworks not yet loaded locally — shown in the target selector and auto-loaded when selected */
  serverFrameworks?: Array<{ id: string; title: string }>
  /** Load a framework from the server into the local session (called when a server-only target is selected) */
  onLoadTargetFramework?: (id: string) => Promise<void>
  /** Called with a serialized alignment CFPackage when the user saves pending associations. */
  onSaveAlignments?: (cfPackage: unknown) => Promise<void>
  /** Called when the user expands a target framework — returns any previously-saved alignment doc ID and associations for that pairing. */
  onLoadAlignmentsForTarget?: (targetId: string) => Promise<AlignmentPreload>
  /** Called once on mount to discover all frameworks that already have saved alignments with the source. Used to pre-populate the target list. */
  onDiscoverAlignedTargets?: (sourceId: string) => Promise<Array<{ targetId: string; alignmentDocId: string }>>
  /** The framework as loaded — its inline external alignments are shown read-only. */
  loadedFramework?: Framework
  /** Changes whenever a save moved associations between the framework and its alignment frameworks — they're rediscovered. */
  alignmentsRevision?: number
  /** Resolves item identifiers to the hosted frameworks that hold them; unresolved destinations are shown as remote. */
  onLookupItemDocuments?: (identifiers: string[]) => Promise<Record<string, HostedDocumentRef>>
  /** CASE Global search in the Add Target Framework picker. Absent when there is no signed-in tenant. */
  cge?: CgeTargetSupport
}

export type CgeTargetSupport = {
  tenantId: string
  api: CaseApiClient
  /** Caches a CASE Global framework on this server (read-only) and returns its document id. */
  onAddTarget: (framework: CgeFrameworkSummary) => Promise<string>
  /** Ids of the server frameworks that are read-only CASE Global caches. */
  cachedFrameworkIds: ReadonlySet<string>
  /** Downloads a cached framework from its publisher again and reloads it. */
  onRefreshTarget: (docId: string) => Promise<void>
}

// ── Helpers: build tree data from a domain Framework ──────────────────────

function domainFrameworkToCfItems(framework: Framework): CFItem[] {
  return [...framework.items.values()].map((item) => {
    const md = (item.metadata ?? {}) as Record<string, unknown>
    return {
      identifier: String(item.id),
      uri: (md.caseUri as string) || `urn:case:item:${String(item.id)}`,
      fullStatement: item.statement,
      humanCodingScheme: md.humanCodingScheme as string | undefined,
      abbreviatedStatement: md.abbreviatedStatement as string | undefined,
      lastChangeDateTime: (md.lastChangeDateTime as string) || new Date().toISOString(),
    }
  })
}

function domainFrameworkToEdges(framework: Framework): FrameworkEdgeRecord[] {
  const frameworkId = String(framework.id)
  return [...framework.associations.values()]
    .filter(
      (a) =>
        (a.associationType === 'isChildOf' || a.associationType === 'isPartOf') &&
        String(a.toItemId) !== frameworkId,
    )
    .map((a) => {
      const md = (a.metadata ?? {}) as Record<string, unknown>
      return {
        parentId: String(a.toItemId),
        childId: String(a.fromItemId),
        sequenceNumber: md.sequenceNumber as number | undefined,
      }
    })
}

function domainFrameworkToRootIds(framework: Framework): string[] {
  const frameworkId = String(framework.id)
  return [...framework.associations.values()]
    .filter(
      (a) =>
        a.associationType === 'isChildOf' && String(a.toItemId) === frameworkId,
    )
    .sort((a, b) => {
      const seqA = ((a.metadata ?? {}) as Record<string, unknown>).sequenceNumber as number ?? Infinity
      const seqB = ((b.metadata ?? {}) as Record<string, unknown>).sequenceNumber as number ?? Infinity
      return seqA - seqB
    })
    .map((a) => String(a.fromItemId))
}

/** A remote target's destinations as flat tree rows, labelled with the title stored on each association. */
function remoteTargetToCfItems(target: ExternalAlignmentTarget): CFItem[] {
  const byId = new Map<string, CFItem>()
  for (const a of target.alignments) {
    if (byId.has(a.toItemId)) continue
    byId.set(a.toItemId, {
      identifier: a.toItemId,
      uri: a.destinationUri,
      fullStatement: a.destinationTitle ?? a.toItemId,
      lastChangeDateTime: '',
    })
  }
  return [...byId.values()].sort((x, y) => x.fullStatement.localeCompare(y.fullStatement, undefined, { numeric: true }))
}

/** Returns all ancestor IDs of itemId, from immediate parent up to the root, in that order. */
function ancestorsFromParentMap(itemId: string, parentMap: Map<string, string | null>): string[] {
  const ancestors: string[] = []
  let current = parentMap.get(itemId)
  while (current !== undefined && current !== null) {
    ancestors.push(current)
    current = parentMap.get(current)
  }
  return ancestors
}

/** Maps every item ID → its parent item ID (null for root items). */
function buildParentMap(nodes: FrameworkTreeNode[], parentId: string | null = null, map = new Map<string, string | null>()): Map<string, string | null> {
  for (const node of nodes) {
    map.set(node.id, parentId)
    buildParentMap(node.children, node.id, map)
  }
  return map
}

/**
 * Finds the nearest item that is currently rendered in `panel`.
 * Returns the item itself (isExact: true) if visible, or the nearest visible
 * ancestor (isExact: false) if the item is collapsed inside a parent.
 */
function findNearestVisible(
  itemId: string,
  parentMap: Map<string, string | null>,
  panel: HTMLElement,
): { id: string; isExact: boolean } | null {
  if (panel.querySelector(`[data-item-id="${itemId}"]`)) return { id: itemId, isExact: true }
  let current = parentMap.get(itemId)
  while (current !== undefined && current !== null) {
    if (panel.querySelector(`[data-item-id="${current}"]`)) return { id: current, isExact: false }
    current = parentMap.get(current)
  }
  return null
}

// ── Component ─────────────────────────────────────────────────────────────

export default function TreePanelView({ availableFrameworks = [], serverFrameworks = [], onLoadTargetFramework, onSaveAlignments, onLoadAlignmentsForTarget, onDiscoverAlignedTargets, loadedFramework, onLookupItemDocuments, alignmentsRevision, cge }: Props) {
  const {
    cfItems,
    frameworkEdges,
    rootItemIds,
    frameworkNodeId,
    frameworkInfo,
    cfDocument,
    selectedNodeId,
    selectNode,
    clearSelection,
    addChild,
    inlineAlignmentEdits,
    addInlineAlignment,
    removeInlineAlignment,
    updateInlineAlignmentType,
  } = useEditor()

  // Where this framework stores its associations to hosted frameworks — the author's choice.
  // Associations to remote frameworks are always stored in it: there's no alignment framework to put them in.
  const storesInline = (cfDocument?.alignmentStorage ?? 'inline') === 'inline'
  // The framework's associations as they'll be saved: as loaded, plus this session's Tree View edits.
  const editedFramework = useMemo(
    () => (loadedFramework ? applyInlineAlignmentEdits(loadedFramework, inlineAlignmentEdits) : undefined),
    [loadedFramework, inlineAlignmentEdits],
  )

  const activeFrameworkId = frameworkNodeId

  // This framework's items as the editor has them, so items added in this session count as its own.
  // Keyed on the identifiers alone: editing an item's text doesn't change which items there are.
  const ownItemIdsKey = useMemo(() => cfItems.map((i) => i.identifier).join('\n'), [cfItems])
  const isOwnItem = useMemo(() => {
    const ids = new Set(ownItemIdsKey ? ownItemIdsKey.split('\n') : [])
    return (id: string) => ids.has(id)
  }, [ownItemIdsKey])

  // ── Core state ──
  const [targets, setTargets] = useState<TargetEntry[]>([])
  const [expandedTargetId, setExpandedTargetId] = useState<string | null>(null)
  const [pendingAssociations, setPendingAssociations] = useState<PendingAssociation[]>([])
  // Inline external alignments, grouped by the hosted framework or remote source they point into.
  const [externalTargets, setExternalTargets] = useState<ExternalAlignmentTarget[]>([])
  // Which hosted framework holds each destination looked up so far (misses are remembered too),
  // so edits only send new destinations to the server.
  const hostedDocumentsRef = useRef<Record<string, HostedDocumentRef>>({})
  const lookedUpIdsRef = useRef<Set<string>>(new Set())
  // Bumped when a framework arrives on the server, so remembered misses are looked up again.
  const [hostedLookupRevision, setHostedLookupRevision] = useState(0)
  // Self alignments: associations between two of this framework's own items, stored in it like
  // its inline external alignments. They're shown under the framework itself as the target.
  const selfAssociations = useMemo<PendingAssociation[]>(
    () => (editedFramework && activeFrameworkId
      ? selfAlignmentsOf(editedFramework, isOwnItem).map((a) => ({ ...a, toFrameworkId: activeFrameworkId, inline: true }))
      : []),
    [editedFramework, activeFrameworkId, isOwnItem],
  )
  const inlineAssociations = useMemo<PendingAssociation[]>(
    () => [
      ...externalTargets.flatMap((t) => t.alignments.map((a) => ({ ...a, toFrameworkId: t.id, inline: true }))),
      ...selfAssociations,
    ],
    [externalTargets, selfAssociations],
  )
  const inlineAssociationIds = useMemo(() => new Set(inlineAssociations.map((a) => a.id)), [inlineAssociations])
  // Everything drawn in the panel: alignment-document associations and inline ones.
  const shownAssociations = useMemo(
    () => (inlineAssociations.length > 0 ? [...pendingAssociations, ...inlineAssociations] : pendingAssociations),
    [pendingAssociations, inlineAssociations],
  )
  const [dragOverItemId, setDragOverItemId] = useState<string | null>(null)
  const [loadingTargetIds, setLoadingTargetIds] = useState<Set<string>>(() => new Set())
  const [loadedTargetIds, setLoadedTargetIds] = useState<Set<string>>(() => new Set())
  const [savingTargetId, setSavingTargetId] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [isAddModalOpen, setIsAddModalOpen] = useState(false)
  const [addModalSource, setAddModalSource] = useState<'server' | 'cge'>('server')
  const [refreshingTargetId, setRefreshingTargetId] = useState<string | null>(null)
  const [refreshError, setRefreshError] = useState<{ targetId: string; message: string } | null>(null)

  // ── Tree expansion state (lifted so line recalculation fires on every expand/collapse) ──
  const [leftExpandedIds, setLeftExpandedIds] = useState<Set<string>>(() => new Set())
  const [rightExpandedIds, setRightExpandedIds] = useState<Set<string>>(() => new Set())

  const handleLeftToggleExpand = useCallback((id: string) => {
    setLeftExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }, [])

  const handleRightToggleExpand = useCallback((id: string) => {
    setRightExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }, [])

  const handleAddChild = useCallback((parentId: string) => {
    addChild(parentId)
    setLeftExpandedIds((prev) => (prev.has(parentId) ? prev : new Set(prev).add(parentId)))
  }, [addChild])
  // ── SVG overlay state ──
  const [lineCoords, setLineCoords] = useState<LineCoord[]>([])
  const [hoveredLineId, setHoveredLineId] = useState<string | null>(null)

  // ── Badge popover state ──
  const [popover, setPopover] = useState<PopoverState | null>(null)

  // ── DOM refs ──
  const containerRef = useRef<HTMLDivElement>(null)
  const leftPanelRef = useRef<HTMLDivElement>(null)
  const rightPanelRef = useRef<HTMLDivElement>(null)

  // Right panel's static header has no variable content, so it's kept in sync with the
  // left panel's header height (which varies with title/description/publisher) instead
  // of hard-coding a height — that way the "Add" buttons below each header stay aligned.
  const [leftHeaderHeight, setLeftHeaderHeight] = useState<number | undefined>(undefined)

  // Stable refs for values used inside recalculateLines (avoids stale closures)
  const shownRef = useRef(shownAssociations)
  shownRef.current = shownAssociations
  const expandedTargetIdRef = useRef(expandedTargetId)
  expandedTargetIdRef.current = expandedTargetId

  const leftParentMapRef = useRef<Map<string, string | null>>(new Map())
  const rightParentMapRef = useRef<Map<string, string | null>>(new Map())

  // ── Tree data ──

  // Tree SHAPE — depends only on structure (edges/root order), never on item
  // content, so editing an item's own fields doesn't force a rebuild of the
  // whole tree. Content is looked up separately via `cfItemsById` below.
  const leftRoots = useMemo(
    () => buildFrameworkTree(frameworkEdges, rootItemIds),
    [frameworkEdges, rootItemIds],
  )

  const cfItemsById = useMemo(
    () => new Map(cfItems.map((item) => [item.identifier, item])),
    [cfItems],
  )

  // Self-alignment target: when the expanded target IS the framework being edited, the right
  // panel must mirror the live editor state (not the stale snapshot in availableFrameworks),
  // otherwise it would show a copy missing any unsaved edits made in this session.
  const isSelfTarget = expandedTargetId !== null && expandedTargetId === activeFrameworkId

  const expandedTargetFramework = useMemo(
    () => (expandedTargetId ? availableFrameworks.find((f) => f.id === expandedTargetId) ?? null : null),
    [expandedTargetId, availableFrameworks],
  )

  // Remote targets aren't frameworks on this server — their rows are the destinations themselves.
  const expandedRemoteTarget = useMemo(
    () => (expandedTargetId && isRemoteTargetId(expandedTargetId) ? externalTargets.find((t) => t.id === expandedTargetId) ?? null : null),
    [expandedTargetId, externalTargets],
  )

  const targetCfItems = useMemo(
    () => {
      if (isSelfTarget) return cfItems
      if (expandedRemoteTarget) return remoteTargetToCfItems(expandedRemoteTarget)
      return expandedTargetFramework ? domainFrameworkToCfItems(expandedTargetFramework.framework) : []
    },
    [isSelfTarget, cfItems, expandedRemoteTarget, expandedTargetFramework],
  )

  const rightRoots = useMemo(() => {
    if (isSelfTarget) return leftRoots
    if (expandedRemoteTarget) return buildFrameworkTree([], targetCfItems.map((i) => i.identifier))
    if (!expandedTargetFramework) return []
    const edges = domainFrameworkToEdges(expandedTargetFramework.framework)
    const roots = domainFrameworkToRootIds(expandedTargetFramework.framework)
    return buildFrameworkTree(edges, roots)
  }, [isSelfTarget, leftRoots, expandedRemoteTarget, targetCfItems, expandedTargetFramework])

  const targetCfItemsById = useMemo(
    () => (isSelfTarget ? cfItemsById : new Map(targetCfItems.map((item) => [item.identifier, item]))),
    [isSelfTarget, cfItemsById, targetCfItems],
  )

  // Keep parent maps current so recalculateLines can walk the tree without stale closure issues
  const leftParentMap = useMemo(() => buildParentMap(leftRoots), [leftRoots])
  const rightParentMap = useMemo(() => buildParentMap(rightRoots), [rightRoots])
  leftParentMapRef.current = leftParentMap
  rightParentMapRef.current = rightParentMap

  // The active framework is included so users can author intra-framework (self) alignments.
  const selectableFrameworks = useMemo(
    () => availableFrameworks.filter((f) => f.cfDocument?.frameworkType !== 'Alignment'),
    [availableFrameworks],
  )

  // Server-side frameworks not yet loaded locally — shown alongside loaded ones in the target selector
  const selectableServerFrameworks = useMemo(() => {
    const loadedIds = new Set(availableFrameworks.map((f) => f.id))
    return serverFrameworks.filter((f) => !loadedIds.has(f.id))
  }, [serverFrameworks, availableFrameworks])

  // A target's title: from the loaded framework, else from the inline-alignment lookup or the server list.
  const targetTitle = useCallback(
    (id: string) =>
      availableFrameworks.find((f) => f.id === id)?.cfDocument.title ??
      externalTargets.find((t) => t.id === id)?.title ??
      serverFrameworks.find((f) => f.id === id)?.title ??
      id,
    [availableFrameworks, externalTargets, serverFrameworks],
  )

  // Associated Frameworks list — the active framework always pinned first, remote sources last,
  // then alphabetical by title.
  const sortedTargets = useMemo(() => {
    return targets.slice().sort((a, b) => {
      if (a.id === activeFrameworkId) return -1
      if (b.id === activeFrameworkId) return 1
      const remoteOrder = Number(isRemoteTargetId(a.id)) - Number(isRemoteTargetId(b.id))
      if (remoteOrder !== 0) return remoteOrder
      return targetTitle(a.id).localeCompare(targetTitle(b.id))
    })
  }, [targets, activeFrameworkId, targetTitle])

  // ── Modal: which frameworks can still be added ──

  const targetIds = useMemo(() => new Set(targets.map((t) => t.id)), [targets])

  const addableLocalFrameworks = useMemo(
    () =>
      selectableFrameworks
        .filter((f) => !targetIds.has(f.id))
        .slice()
        .sort((a, b) => (a.id === activeFrameworkId ? -1 : b.id === activeFrameworkId ? 1 : 0)),
    [selectableFrameworks, targetIds, activeFrameworkId],
  )

  const addableServerFrameworks = useMemo(
    () => selectableServerFrameworks.filter((f) => !targetIds.has(f.id)),
    [selectableServerFrameworks, targetIds],
  )

  // ── Association counts for badges (scoped to expanded target) ──

  const leftAssociationCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const a of shownAssociations) {
      if (a.toFrameworkId === expandedTargetId) {
        counts.set(a.fromItemId, (counts.get(a.fromItemId) ?? 0) + 1)
      }
    }
    return counts
  }, [shownAssociations, expandedTargetId])

  const rightAssociationCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const a of shownAssociations) {
      if (a.toFrameworkId === expandedTargetId) {
        counts.set(a.toItemId, (counts.get(a.toItemId) ?? 0) + 1)
      }
    }
    return counts
  }, [shownAssociations, expandedTargetId])

  // How many associations each item of this framework takes part in, whatever they point to: those
  // stored in it (as they'll be saved) and those in its alignment frameworks. Shown on the item in the tree.
  const relationCounts = useMemo(() => {
    const counts = editedFramework ? associationCountsByItem(editedFramework, isOwnItem) : new Map<string, number>()
    const add = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1)
    for (const a of pendingAssociations) {
      add(a.fromItemId)
      if (a.toFrameworkId === activeFrameworkId && a.toItemId !== a.fromItemId) add(a.toItemId)
    }
    return counts
  }, [editedFramework, isOwnItem, pendingAssociations, activeFrameworkId])

  // ── SVG line calculation ──

  const recalculateLines = useCallback(() => {
    const container = containerRef.current
    const leftPanel = leftPanelRef.current
    const rightPanel = rightPanelRef.current
    if (!container || !leftPanel || !rightPanel) {
      setLineCoords([])
      return
    }

    const containerRect = container.getBoundingClientRect()
    const leftScrollEl = leftPanel.querySelector('[data-scroll-container]')
    const rightScrollEl = rightPanel.querySelector('[data-scroll-container]')

    const computed = shownRef.current
      .filter((assoc) => assoc.toFrameworkId === expandedTargetIdRef.current)
      .flatMap((assoc) => {
      // Use nearest visible ancestor if the exact item is collapsed inside a parent
      const leftHit = findNearestVisible(assoc.fromItemId, leftParentMapRef.current, leftPanel)
      const rightHit = findNearestVisible(assoc.toItemId, rightParentMapRef.current, rightPanel)
      if (!leftHit || !rightHit) return []

      const fromEl = leftPanel.querySelector<HTMLElement>(`[data-item-id="${leftHit.id}"]`)
      const toEl = rightPanel.querySelector<HTMLElement>(`[data-item-id="${rightHit.id}"]`)
      if (!fromEl || !toEl) return []

      const fromRect = fromEl.getBoundingClientRect()
      const toRect = toEl.getBoundingClientRect()

      // Skip if the rendered endpoint is scrolled outside its panel viewport
      if (leftScrollEl) {
        const r = leftScrollEl.getBoundingClientRect()
        if (fromRect.bottom < r.top || fromRect.top > r.bottom) return []
      }
      if (rightScrollEl) {
        const r = rightScrollEl.getBoundingClientRect()
        if (toRect.bottom < r.top || toRect.top > r.bottom) return []
      }

      const x1 = fromRect.right - containerRect.left
      const y1 = fromRect.top + fromRect.height / 2 - containerRect.top
      const x2 = toRect.left - containerRect.left
      const y2 = toRect.top + toRect.height / 2 - containerRect.top

      const cpOffset = Math.min(100, Math.abs(x2 - x1) * 0.45)
      const d = `M ${x1} ${y1} C ${x1 + cpOffset} ${y1}, ${x2 - cpOffset} ${y2}, ${x2} ${y2}`

      return [{ id: assoc.id, d, midX: (x1 + x2) / 2, midY: (y1 + y2) / 2, isDashed: !(leftHit.isExact && rightHit.isExact) }]
    })

    setLineCoords(computed)
  }, [])

  // Recalculate whenever associations, target, or expansion state changes.
  // Expansion changes alter which items are in the DOM, so lines must be redrawn
  // (collapsed items fall back to their nearest visible ancestor).
  // targetFramework?.id catches the null→resolved transition for server-only frameworks.
  useEffect(() => {
    const id = requestAnimationFrame(recalculateLines)
    return () => cancelAnimationFrame(id)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownAssociations, expandedTargetId, expandedTargetFramework?.id ?? null, expandedRemoteTarget, leftExpandedIds, rightExpandedIds, recalculateLines])

  // Recalculate on scroll and resize
  useEffect(() => {
    const leftScroll = leftPanelRef.current?.querySelector('[data-scroll-container]')
    const rightScroll = rightPanelRef.current?.querySelector('[data-scroll-container]')
    const container = containerRef.current

    const listener = () => requestAnimationFrame(recalculateLines)

    leftScroll?.addEventListener('scroll', listener, { passive: true })
    rightScroll?.addEventListener('scroll', listener, { passive: true })
    globalThis.addEventListener('resize', listener, { passive: true })

    const obs = new ResizeObserver(listener)
    if (container) obs.observe(container)

    return () => {
      leftScroll?.removeEventListener('scroll', listener)
      rightScroll?.removeEventListener('scroll', listener)
      globalThis.removeEventListener('resize', listener)
      obs.disconnect()
    }
  }, [recalculateLines, expandedTargetId])

  // Track the left panel's header height so the right panel's header can match it
  useEffect(() => {
    const header = leftPanelRef.current?.querySelector('[data-tree-panel-header]')
    if (!header) return

    const sync = () => setLeftHeaderHeight(header.getBoundingClientRect().height)
    sync()

    const obs = new ResizeObserver(sync)
    obs.observe(header)
    return () => obs.disconnect()
  }, [frameworkInfo.title, cfDocument?.description, cfDocument?.publisher])

  // Close popover on outside click
  useEffect(() => {
    if (!popover) return
    const onDown = () => setPopover(null)
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [popover])

  // Pre-populate the target list with frameworks that already have saved alignment docs,
  // then eagerly load their associations so counts are visible without expanding.
  useEffect(() => {
    if (!activeFrameworkId || !onDiscoverAlignedTargets) return
    // Anything loaded from alignment frameworks before a save moved associations may be gone.
    setPendingAssociations([])
    setLoadedTargetIds(new Set())
    void (async () => {
      const discovered = await onDiscoverAlignedTargets(activeFrameworkId)
      if (!discovered.length) return

      // Self-alignments (targetId === activeFrameworkId) are legitimate and kept.
      const newEntries = discovered

      setTargets((prev) => {
        const existingIds = new Set(prev.map((t) => t.id))
        const toAdd = newEntries
          .filter((d) => !existingIds.has(d.targetId))
          .map((d) => ({ id: d.targetId, alignmentDocId: d.alignmentDocId, hasUnsavedChanges: false }))
        return toAdd.length > 0 ? [...prev, ...toAdd] : prev
      })

      if (!onLoadAlignmentsForTarget) return

      const targetIds = newEntries.map((e) => e.targetId)
      setLoadingTargetIds((prev) => new Set([...prev, ...targetIds]))

      await Promise.allSettled(
        newEntries.map(async ({ targetId }) => {
          try {
            const { docId, associations } = await onLoadAlignmentsForTarget(targetId)
            setTargets((prev) =>
              prev.map((t) => (t.id === targetId ? { ...t, alignmentDocId: docId } : t)),
            )
            setPendingAssociations((prev) => [
              ...prev.filter((a) => a.toFrameworkId !== targetId),
              ...(associations as PendingAssociation[]),
            ])
            setLoadedTargetIds((prev) => new Set([...prev, targetId]))
          } finally {
            setLoadingTargetIds((prev) => {
              const next = new Set(prev)
              next.delete(targetId)
              return next
            })
          }
        }),
      )
    })()
  }, [activeFrameworkId, onDiscoverAlignedTargets, onLoadAlignmentsForTarget, alignmentsRevision])

  // Inline external alignments: the framework's own associations to items outside it. The server
  // says which hosted framework holds each destination; everything else is remote. Each hosted
  // framework and remote source joins the target list.
  useEffect(() => {
    const alignments = editedFramework ? externalAlignmentsOf(editedFramework, isOwnItem) : []
    if (alignments.length === 0) {
      setExternalTargets([])
      return
    }

    let cancelled = false
    const show = (hostedDocuments: Record<string, HostedDocumentRef>) => {
      if (cancelled) return
      const grouped = groupExternalAlignments(alignments, hostedDocuments)
      setExternalTargets(grouped)
      setTargets((prev) => {
        // A remote source with no associations left (e.g. its framework is now hosted) is dropped.
        const groupedIds = new Set(grouped.map((t) => t.id))
        const kept = prev.filter((t) => !isRemoteTargetId(t.id) || groupedIds.has(t.id))
        const existingIds = new Set(kept.map((t) => t.id))
        const toAdd = grouped
          .filter((t) => !existingIds.has(t.id))
          .map((t) => ({ id: t.id, alignmentDocId: globalThis.crypto?.randomUUID?.() ?? `align-${Date.now()}-${t.id}`, hasUnsavedChanges: false }))
        return toAdd.length > 0 || kept.length !== prev.length ? [...kept, ...toAdd] : prev
      })
    }

    const candidates = hostedLookupCandidates(alignments).filter((id) => !lookedUpIdsRef.current.has(id))
    if (!onLookupItemDocuments || candidates.length === 0) {
      show(hostedDocumentsRef.current)
    } else {
      onLookupItemDocuments(candidates)
        .then((found) => {
          candidates.forEach((id) => lookedUpIdsRef.current.add(id))
          hostedDocumentsRef.current = { ...hostedDocumentsRef.current, ...found }
          show(hostedDocumentsRef.current)
        })
        .catch((err: unknown) => {
          console.warn('[TreePanelView] Failed to resolve hosted frameworks of inline alignments:', err)
          show(hostedDocumentsRef.current)
        })
    }
    return () => { cancelled = true }
  }, [editedFramework, isOwnItem, onLookupItemDocuments, hostedLookupRevision])

  // A framework with self alignments is its own target, like the frameworks its inline alignments point into.
  const hasSelfAssociations = selfAssociations.length > 0
  useEffect(() => {
    if (!hasSelfAssociations || !activeFrameworkId) return
    setTargets((prev) => (prev.some((t) => t.id === activeFrameworkId)
      ? prev
      : [...prev, { id: activeFrameworkId, alignmentDocId: globalThis.crypto?.randomUUID?.() ?? `align-${Date.now()}-${activeFrameworkId}`, hasUnsavedChanges: false }]))
  }, [hasSelfAssociations, activeFrameworkId])

  // When expanding a pre-populated target whose framework data isn't loaded yet, fetch it
  useEffect(() => {
    if (!expandedTargetId || !onLoadTargetFramework || isRemoteTargetId(expandedTargetId)) return
    const isLoaded = availableFrameworks.some((f) => f.id === expandedTargetId)
    if (isLoaded) return
    const id = expandedTargetId
    setLoadingTargetIds((prev) => new Set([...prev, id]))
    void onLoadTargetFramework(id).finally(() => {
      setLoadingTargetIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandedTargetId, onLoadTargetFramework])
  // availableFrameworks intentionally omitted — only needs to run when the expanded target changes

  // Load associations when a target is expanded for the first time
  useEffect(() => {
    if (!expandedTargetId || loadedTargetIds.has(expandedTargetId) || !onLoadAlignmentsForTarget || isRemoteTargetId(expandedTargetId)) return
    const id = expandedTargetId
    setLoadingTargetIds((prev) => new Set([...prev, id]))
    void onLoadAlignmentsForTarget(id)
      .then(({ docId, associations }) => {
        setTargets((prev) => prev.map((t) => (t.id === id ? { ...t, alignmentDocId: docId } : t)))
        setPendingAssociations((prev) => [
          ...prev.filter((a) => a.toFrameworkId !== id),
          ...(associations as PendingAssociation[]),
        ])
        setLoadedTargetIds((prev) => new Set([...prev, id]))
      })
      .catch(() => { /* keep existing state */ })
      .finally(() => {
        setLoadingTargetIds((prev) => {
          const next = new Set(prev)
          next.delete(id)
          return next
        })
      })
  }, [expandedTargetId, loadedTargetIds, onLoadAlignmentsForTarget])

  // ── Mutation helpers ──

  const removePendingAssociation = useCallback((id: string) => {
    setPendingAssociations((prev) => {
      const assoc = prev.find((a) => a.id === id)
      if (assoc) {
        setTargets((ts) => ts.map((t) => (t.id === assoc.toFrameworkId ? { ...t, hasUnsavedChanges: true } : t)))
      }
      return prev.filter((a) => a.id !== id)
    })
  }, [])

  // ── Drag handlers ──

  // Stable references: FrameworkTreeItem is React.memo'd, so unstable callback
  // identities here would force every visible row to re-render on every
  // TreePanelView render (defeating the memo).
  const handleSelect = selectNode

  // The item details panel opens over the right-hand panel, so close it once a drag starts.
  // Deferred: Chrome can cancel a drag when the page changes during dragstart itself.
  const handleLeftDragStart = useCallback(() => {
    if (selectedNodeId) globalThis.setTimeout(clearSelection, 0)
  }, [selectedNodeId, clearSelection])

  const handleRightDragOver = useCallback((id: string) => setDragOverItemId(id), [])
  const handleRightDragLeave = useCallback(() => setDragOverItemId(null), [])

  const handleRightDrop = useCallback((toItemId: string, e: React.DragEvent) => {
    const fromItemId = e.dataTransfer.getData('text/plain')
    if (!fromItemId || !expandedTargetId) return
    if (fromItemId === toItemId) {
      // An item can't be aligned to itself.
      setDragOverItemId(null)
      return
    }

    // Resolve canonical URIs from the loaded CFItem data so they survive round-trips,
    // including the case where the destination framework is on a different server.
    const fromCfItem = cfItemsById.get(fromItemId)
    const toCfItem = targetCfItemsById.get(toItemId)
    const originUri = fromCfItem?.uri ?? `urn:case:item:${fromItemId}`
    const destinationUri = toCfItem?.uri ?? `urn:case:item:${toItemId}`

    // Inline: the association is stored in this framework and saved with it — as CASE 1.1 stores an
    // association, in the document of its origin. That includes self alignments.
    if (storesInline || isRemoteTargetId(expandedTargetId)) {
      // The same link already stored here isn't added twice.
      const isDuplicate = inlineAssociations.some((a) =>
        a.toFrameworkId === expandedTargetId && a.fromItemId === fromItemId && a.toItemId === toItemId && a.associationType === 'isRelatedTo')
      if (isDuplicate) {
        setDragOverItemId(null)
        return
      }
      // A remote destination keeps what's known about it from the associations already pointing there.
      const known = inlineAssociations.find((a) => a.toItemId === toItemId)
      const knownMetadata = known
        ? editedFramework?.associations.get(known.id as AssociationId)?.metadata
        : undefined
      if (!isRemoteTargetId(expandedTargetId) && expandedTargetId !== activeFrameworkId) {
        hostedDocumentsRef.current = {
          ...hostedDocumentsRef.current,
          [toItemId]: { identifier: expandedTargetId, title: targetTitle(expandedTargetId) },
        }
        lookedUpIdsRef.current.add(toItemId)
      }
      const association: Association = {
        id: (globalThis.crypto?.randomUUID?.() ?? `assoc-${Date.now()}`) as AssociationId,
        fromItemId: fromItemId as ItemId,
        toItemId: toItemId as ItemId,
        associationType: 'isRelatedTo' as AssociationType,
        metadata: {
          originUri,
          destinationUri: knownMetadata?.destinationUri ?? destinationUri,
          destinationTitle: knownMetadata?.destinationTitle ??
            (toCfItem?.humanCodingScheme ?? toCfItem?.abbreviatedStatement ?? toCfItem?.fullStatement)?.slice(0, 200),
          ...(knownMetadata?.destinationTargetType ? { destinationTargetType: knownMetadata.destinationTargetType } : {}),
        },
      }
      addInlineAlignment(association)
      setDragOverItemId(null)
      return
    }

    setPendingAssociations((prev) => [
      ...prev,
      {
        id: globalThis.crypto?.randomUUID?.() ?? `assoc-${Date.now()}`,
        fromItemId,
        toItemId,
        toFrameworkId: expandedTargetId,
        associationType: 'isRelatedTo',
        originUri,
        destinationUri,
      },
    ])
    setTargets((prev) => prev.map((t) => (t.id === expandedTargetId ? { ...t, hasUnsavedChanges: true } : t)))
    setDragOverItemId(null)
  }, [expandedTargetId, cfItemsById, targetCfItemsById, storesInline, activeFrameworkId, inlineAssociations, editedFramework, targetTitle, addInlineAlignment])

  const handleAssociationTypeChange = useCallback((id: string, newType: string) => {
    setPendingAssociations((prev) => {
      const assoc = prev.find((a) => a.id === id)
      if (assoc) {
        setTargets((ts) => ts.map((t) => (t.id === assoc.toFrameworkId ? { ...t, hasUnsavedChanges: true } : t)))
      }
      return prev.map((a) => (a.id === id ? { ...a, associationType: newType } : a))
    })
  }, [])

  // Clicking a solid line collapses both panels by one level (inverse of dashed-line click).
  const handleSolidLineClick = useCallback((assocId: string) => {
    const assoc = shownRef.current.find((a) => a.id === assocId)
    if (!assoc) return
    const leftParentId = leftParentMapRef.current.get(assoc.fromItemId)
    const rightParentId = rightParentMapRef.current.get(assoc.toItemId)
    if (leftParentId !== null && leftParentId !== undefined) {
      setLeftExpandedIds((prev) => { const next = new Set(prev); next.delete(leftParentId); return next })
    }
    if (rightParentId !== null && rightParentId !== undefined) {
      setRightExpandedIds((prev) => { const next = new Set(prev); next.delete(rightParentId); return next })
    }
  }, [])

  // Clicking a dashed line expands both panels to reveal the actual aligned items.
  const handleDashedLineClick = useCallback((assocId: string) => {
    const assoc = shownRef.current.find((a) => a.id === assocId)
    if (!assoc) return
    const leftAncestors = ancestorsFromParentMap(assoc.fromItemId, leftParentMapRef.current)
    const rightAncestors = ancestorsFromParentMap(assoc.toItemId, rightParentMapRef.current)
    if (leftAncestors.length > 0) {
      setLeftExpandedIds((prev) => {
        const next = new Set(prev)
        leftAncestors.forEach((id) => next.add(id))
        return next
      })
    }
    if (rightAncestors.length > 0) {
      setRightExpandedIds((prev) => {
        const next = new Set(prev)
        rightAncestors.forEach((id) => next.add(id))
        return next
      })
    }
  }, [])

  // ── Badge popover handlers ──

  const handleLeftBadgeClick = useCallback((itemId: string, e: React.MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    setPopover({ itemId, side: 'left', x: rect.right + 8, y: rect.top })
  }, [])

  const handleRightBadgeClick = useCallback((itemId: string, e: React.MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    setPopover({ itemId, side: 'right', x: rect.left - 8, y: rect.top })
  }, [])

  // Associations relevant to the open popover
  const popoverAssociations = useMemo(() => {
    if (!popover) return []
    return shownAssociations.filter((a) =>
      a.toFrameworkId === expandedTargetId &&
      (popover.side === 'left' ? a.fromItemId === popover.itemId : a.toItemId === popover.itemId),
    )
  }, [popover, shownAssociations, expandedTargetId])

  // ── Save alignments ──

  const handleSaveAlignments = useCallback(async () => {
    const targetId = expandedTargetId
    if (!targetId || !expandedTargetFramework || !onSaveAlignments) return
    const target = targets.find((t) => t.id === targetId)
    if (!target?.hasUnsavedChanges) return

    setSavingTargetId(targetId)
    setSaveError(null)
    try {
      const now = new Date().toISOString()
      const sourceTitle = frameworkInfo.title
      const targetAssociations = pendingAssociations.filter((a) => a.toFrameworkId === targetId)

      const cfPackage = buildAlignmentFrameworkPackage({
        identifier: target.alignmentDocId,
        source: { identifier: activeFrameworkId ?? '', title: sourceTitle },
        target: {
          identifier: targetId,
          title: isSelfTarget ? sourceTitle : (expandedTargetFramework.cfDocument.title ?? targetId),
        },
        creator: cfDocument?.creator ?? 'OpenCASE',
        now,
        associations: targetAssociations.map((a) => {
          const fromItem = cfItems.find((i) => i.identifier === a.fromItemId)
          const toItem = targetCfItems.find((i) => i.identifier === a.toItemId)
          const fromTitle = (fromItem?.humanCodingScheme ?? fromItem?.abbreviatedStatement ?? fromItem?.fullStatement ?? a.fromItemId).slice(0, 200)
          const toTitle = (toItem?.humanCodingScheme ?? toItem?.abbreviatedStatement ?? toItem?.fullStatement ?? a.toItemId).slice(0, 200)
          return {
            identifier: a.id,
            uri: `/ims/case/v1p1/CFAssociations/${a.id}`,
            associationType: a.associationType,
            originNodeURI: { title: fromTitle, identifier: a.fromItemId, uri: a.originUri },
            destinationNodeURI: { title: toTitle, identifier: a.toItemId, uri: a.destinationUri },
            lastChangeDateTime: now,
          }
        }),
      })

      await onSaveAlignments(cfPackage)

      // Reload from server to keep associations current after save.
      if (onLoadAlignmentsForTarget) {
        try {
          const { docId, associations } = await onLoadAlignmentsForTarget(targetId)
          setTargets((prev) =>
            prev.map((t) => (t.id === targetId ? { ...t, alignmentDocId: docId, hasUnsavedChanges: false } : t)),
          )
          setPendingAssociations((prev) => [
            ...prev.filter((a) => a.toFrameworkId !== targetId),
            ...(associations as PendingAssociation[]),
          ])
        } catch {
          setTargets((prev) =>
            prev.map((t) => (t.id === targetId ? { ...t, hasUnsavedChanges: false } : t)),
          )
        }
      } else {
        setTargets((prev) =>
          prev.map((t) => (t.id === targetId ? { ...t, hasUnsavedChanges: false } : t)),
        )
      }
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setSavingTargetId(null)
    }
  }, [expandedTargetId, expandedTargetFramework, isSelfTarget, onSaveAlignments, targets, pendingAssociations, activeFrameworkId, cfDocument, frameworkInfo, cfItems, targetCfItems, onLoadAlignmentsForTarget])

  // ── Target accordion management ──

  const handleExpandTarget = useCallback((id: string) => {
    if (id === expandedTargetId) {
      // Clicking the same accordion entry collapses it
      setExpandedTargetId(null)
      return
    }
    const currentTarget = targets.find((t) => t.id === expandedTargetId)
    if (currentTarget?.hasUnsavedChanges) {
      if (!window.confirm('You have unsaved alignment changes. Discard them and switch?')) return
      setPendingAssociations((prev) => prev.filter((a) => a.toFrameworkId !== expandedTargetId))
      setTargets((prev) =>
        prev.map((t) => (t.id === expandedTargetId ? { ...t, hasUnsavedChanges: false } : t)),
      )
    }
    setExpandedTargetId(id)
    setRightExpandedIds(new Set())
    setPopover(null)
    setDragOverItemId(null)
  }, [expandedTargetId, targets])

  const handleAddTarget = useCallback(async (id: string) => {
    const isLoaded = availableFrameworks.some((f) => f.id === id)
    if (!isLoaded && onLoadTargetFramework) {
      setLoadingTargetIds((prev) => new Set([...prev, id]))
      try {
        await onLoadTargetFramework(id)
      } finally {
        setLoadingTargetIds((prev) => {
          const next = new Set(prev)
          next.delete(id)
          return next
        })
      }
    }
    setTargets((prev) => {
      if (prev.some((t) => t.id === id)) return prev
      const newDocId = globalThis.crypto?.randomUUID?.() ?? `align-${Date.now()}`
      return [...prev, { id, alignmentDocId: newDocId, hasUnsavedChanges: false }]
    })
    setIsAddModalOpen(false)
    handleExpandTarget(id)
  }, [availableFrameworks, onLoadTargetFramework, handleExpandTarget])

  const handleAddCgeTarget = useCallback(async (framework: CgeFrameworkSummary) => {
    if (!cge) return
    const docId = await cge.onAddTarget(framework)
    // The new copy may hold destinations that were looked up before as not hosted.
    for (const id of [...lookedUpIdsRef.current]) {
      if (!hostedDocumentsRef.current[id]) lookedUpIdsRef.current.delete(id)
    }
    setHostedLookupRevision((r) => r + 1)
    if (targetIds.has(docId)) {
      // Already a target: show it rather than toggling it closed.
      setIsAddModalOpen(false)
      if (expandedTargetId !== docId) handleExpandTarget(docId)
      return
    }
    await handleAddTarget(docId)
  }, [cge, targetIds, expandedTargetId, handleExpandTarget, handleAddTarget])

  const handleRefreshTarget = useCallback(async (id: string) => {
    if (!cge) return
    setRefreshingTargetId(id)
    setRefreshError(null)
    try {
      await cge.onRefreshTarget(id)
    } catch (e) {
      setRefreshError({ targetId: id, message: formatApiErrorMessage(e, 'Refresh from the publisher failed') })
    } finally {
      setRefreshingTargetId(null)
    }
  }, [cge])

  // ── Layout ──

  const panelHeight = 'h-[calc(100vh-128px)]'
  const panelClass = `${panelHeight} flex w-full max-w-[720px] flex-col overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm`

  return (
    <div
      className="flex h-full w-full overflow-y-auto px-8 py-8"
      onDragEnd={() => setDragOverItemId(null)}
    >
      {/* Two-panel row — SVG overlay lives inside this relative container */}
      <div
        ref={containerRef}
        className="relative flex w-full gap-8 mx-auto"
        style={{ maxWidth: 'calc(720px * 2 + 2rem)' }}
      >
        {/* SVG association lines overlay */}
        {lineCoords.length > 0 && (
          <svg
            className="pointer-events-none absolute inset-0"
            style={{ width: '100%', height: '100%', overflow: 'visible' }}
            aria-hidden
          >
            {lineCoords.map((line) => {
              const isHovered = hoveredLineId === line.id
              // Teal for associations stored in this framework, purple for those in an alignment document.
              const isInline = inlineAssociationIds.has(line.id)
              return (
                <g key={line.id}>
                  {/* Transparent hit area — solid lines collapse one level, dashed lines expand to reveal items */}
                  <path
                    d={line.d}
                    stroke="transparent"
                    strokeWidth={16}
                    fill="none"
                    className="pointer-events-auto cursor-pointer"
                    onMouseEnter={() => setHoveredLineId(line.id)}
                    onMouseLeave={() => setHoveredLineId(null)}
                    onClick={() => line.isDashed
                      ? handleDashedLineClick(line.id)
                      : handleSolidLineClick(line.id)
                    }
                  />
                  {/* Visible stroke: solid when both items are visible, dashed when proxied via ancestor */}
                  <path
                    d={line.d}
                    stroke={isInline ? (isHovered ? '#0f766e' : '#2dd4bf') : (isHovered ? '#9333ea' : '#c084fc')}
                    strokeWidth={isHovered ? 2.5 : 1.5}
                    strokeDasharray={line.isDashed ? '5 3' : undefined}
                    fill="none"
                    className="pointer-events-none"
                    style={{ transition: 'stroke 0.1s, stroke-width 0.1s' }}
                  />
                </g>
              )
            })}
          </svg>
        )}

        {/* Left panel — source framework */}
        <div ref={leftPanelRef} className={panelClass}>
          <div className="flex h-full flex-col overflow-hidden">
            <div className="flex-1 min-h-0 overflow-hidden">
              <FrameworkTreeList
                title={frameworkInfo.title}
                description={cfDocument?.description}
                publisher={cfDocument?.publisher}
                frameworkNodeId={frameworkNodeId}
                roots={leftRoots}
                cfItemsById={cfItemsById}
                selectedId={selectedNodeId}
                expandedIds={leftExpandedIds}
                onToggleExpand={handleLeftToggleExpand}
                onSelect={handleSelect}
                onAddChild={handleAddChild}
                isDraggable={Boolean(expandedTargetFramework) || expandedRemoteTarget !== null}
                onDragStart={handleLeftDragStart}
                associationCounts={leftAssociationCounts}
                relationCounts={relationCounts}
                onBadgeClick={handleLeftBadgeClick}
                belowHeaderSlot={(
                  <button
                    type="button"
                    onClick={() => { if (frameworkNodeId) addChild(frameworkNodeId) }}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 px-3 py-2 text-xs text-slate-500 transition-colors hover:border-teal-400 hover:text-teal-600 focus:outline-none"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add framework item
                  </button>
                )}
              />
            </div>
          </div>
        </div>

        {/* Right panel — accordion list of target frameworks */}
        <div ref={rightPanelRef} className={panelClass}>
          <div className="flex h-full flex-col overflow-hidden">
            <div
              className="shrink-0 border-b border-black/10 bg-blue-50 px-4 py-3"
              style={leftHeaderHeight ? { height: leftHeaderHeight } : undefined}
            >
              <p className="text-sm font-semibold text-slate-800">Associated Frameworks</p>
            </div>

            <div className="shrink-0 border-b border-black/10 p-3">
              <button
                type="button"
                onClick={() => setIsAddModalOpen(true)}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 px-3 py-2 text-xs text-slate-500 transition-colors hover:border-teal-400 hover:text-teal-600 focus:outline-none"
              >
                <Plus className="h-3.5 w-3.5" />
                Add associated framework
              </button>
            </div>

            <div className="flex-1 overflow-y-auto">
              {targets.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 px-6 py-16 text-center text-sm text-slate-400">
                  <p className="font-medium text-slate-500">No target frameworks</p>
                  <p className="text-xs leading-relaxed">
                    Add a framework below, then drag items from the left panel onto items here to
                    create crosswalk associations.
                  </p>
                </div>
              ) : (
                sortedTargets.map((target) => {
                  const fw = availableFrameworks.find((f) => f.id === target.id)
                  const isRemote = isRemoteTargetId(target.id)
                  const isExpanded = target.id === expandedTargetId
                  const targetAssocCount = shownAssociations.filter((a) => a.toFrameworkId === target.id).length
                  const pendingAssocCount = pendingAssociations.filter((a) => a.toFrameworkId === target.id).length
                  const isLoading = loadingTargetIds.has(target.id)
                  const isSelf = target.id === activeFrameworkId
                  const isCgeCache = cge?.cachedFrameworkIds.has(target.id) === true
                  const isRefreshing = refreshingTargetId === target.id

                  return (
                    <div key={target.id} className="border-b border-black/10 last:border-b-0">
                      <div className="flex items-center hover:bg-slate-50">
                      <button
                        type="button"
                        onClick={() => { handleExpandTarget(target.id) }}
                        className="flex min-w-0 flex-1 items-center gap-2 py-3 pl-4 pr-2 text-left transition-colors"
                      >
                        <ChevronRight
                          className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${isExpanded ? 'rotate-90' : ''}`}
                        />
                        <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-700">
                          {targetTitle(target.id)}
                          {isSelf && <span className="text-slate-400"> (this framework)</span>}
                          {isRemote && <span className="text-slate-400"> (not on this server)</span>}
                          {isCgeCache && <span className="text-slate-400"> (CASE Global)</span>}
                        </span>
                        {isLoading && (
                          <span className="shrink-0 animate-pulse text-[10px] text-slate-400">Loading…</span>
                        )}
                        {targetAssocCount > 0 && !isLoading && (
                          <span className="shrink-0 rounded-full bg-purple-100 px-1.5 py-0.5 text-[10px] font-medium text-purple-700">
                            {targetAssocCount}
                          </span>
                        )}
                        {target.hasUnsavedChanges && (
                          <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" title="Unsaved changes" />
                        )}
                      </button>
                      {isCgeCache && (
                        <button
                          type="button"
                          onClick={() => { void handleRefreshTarget(target.id) }}
                          disabled={isRefreshing || isLoading}
                          title="Refresh from the publisher"
                          aria-label={`Refresh ${targetTitle(target.id)} from the publisher`}
                          className="mr-3 shrink-0 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-teal-600 disabled:opacity-50"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                        </button>
                      )}
                      </div>
                      {refreshError?.targetId === target.id && (
                        <p className="mx-4 mb-2 rounded bg-rose-50 px-2 py-1 text-xs text-rose-700">{refreshError.message}</p>
                      )}

                      {isExpanded && (fw || isRemote) && (
                        <div className="flex flex-col border-t border-black/5">
                          <div className="flex max-h-[calc(100vh-330px)] flex-col overflow-hidden">
                            <FrameworkTreeList
                              title={targetTitle(target.id)}
                              frameworkNodeId={null}
                              roots={rightRoots}
                              cfItemsById={targetCfItemsById}
                              selectedId={null}
                              expandedIds={rightExpandedIds}
                              onToggleExpand={handleRightToggleExpand}
                              noHeader
                              isDropTarget
                              onDragOver={handleRightDragOver}
                              onDragLeave={handleRightDragLeave}
                              onDrop={handleRightDrop}
                              dragOverItemId={dragOverItemId}
                              associationCounts={rightAssociationCounts}
                              onBadgeClick={handleRightBadgeClick}
                              showUriLinks={isRemote}
                            />
                          </div>
                          {onSaveAlignments && target.hasUnsavedChanges && (
                            <div className="flex shrink-0 items-center justify-between gap-3 border-t border-black/10 bg-slate-50 px-4 py-2.5">
                              <span className="text-xs text-slate-600">
                                {pendingAssocCount > 0
                                  ? `${pendingAssocCount} association${pendingAssocCount !== 1 ? 's' : ''} — unsaved`
                                  : 'Unsaved changes'}
                              </span>
                              <div className="flex items-center gap-2">
                                {saveError && (
                                  <span className="max-w-[140px] truncate text-xs text-red-600" title={saveError}>
                                    {saveError}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  disabled={savingTargetId === target.id}
                                  onClick={handleSaveAlignments}
                                  className="rounded-lg bg-purple-600 px-3 py-1 text-xs font-medium text-white hover:bg-purple-700 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-purple-400/40"
                                >
                                  {savingTargetId === target.id ? 'Saving…' : 'Save'}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Badge popover — fixed-position, rendered outside the scroll container */}
      {popover && popoverAssociations.length > 0 && (
        <div
          style={{
            position: 'fixed',
            zIndex: 50,
            top: popover.y,
            ...(popover.side === 'left'
              ? { left: popover.x }
              : { right: globalThis.innerWidth - popover.x }),
          }}
          className="min-w-[220px] max-w-[300px] rounded-xl border border-black/10 bg-white p-2 shadow-xl"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <p className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            {popoverAssociations.length} association{popoverAssociations.length !== 1 ? 's' : ''}
          </p>
          {popoverAssociations.map((assoc) => {
            const connectedItem =
              popover.side === 'left'
                ? targetCfItems.find((i) => i.identifier === assoc.toItemId)
                : cfItems.find((i) => i.identifier === assoc.fromItemId)
            const label =
              connectedItem?.humanCodingScheme ??
              connectedItem?.abbreviatedStatement ??
              connectedItem?.fullStatement ??
              (popover.side === 'left' ? assoc.toItemId : assoc.fromItemId)
            return (
              <div
                key={assoc.id}
                className="flex items-center gap-2 rounded-lg px-1 py-1.5 hover:bg-slate-50"
              >
                {assoc.inline && !storesInline && !isRemoteTargetId(assoc.toFrameworkId) && assoc.toFrameworkId !== activeFrameworkId ? (
                  <span
                    className="shrink-0 rounded-full bg-purple-100 px-1.5 py-0.5 text-[10px] font-medium text-purple-700"
                    title="Stored in this framework — shown read-only"
                  >
                    {ALIGNMENT_ASSOCIATION_TYPES.find((t) => t.value === assoc.associationType)?.label ?? assoc.associationType}
                  </span>
                ) : (
                <select
                  className="shrink-0 rounded-full bg-purple-100 px-1.5 py-0.5 text-[10px] font-medium text-purple-700 border-none focus:outline-none focus:ring-1 focus:ring-purple-400 cursor-pointer"
                  value={assoc.associationType}
                  onChange={(e) => (assoc.inline
                    ? updateInlineAlignmentType(assoc.id, e.target.value)
                    : handleAssociationTypeChange(assoc.id, e.target.value))}
                  title="Association type"
                >
                  {ALIGNMENT_ASSOCIATION_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>{t.label}</option>
                  ))}
                  {/* Preserve any loaded type not in the standard list */}
                  {!ALIGNMENT_ASSOCIATION_TYPES.some((t) => t.value === assoc.associationType) && (
                    <option value={assoc.associationType}>{assoc.associationType}</option>
                  )}
                </select>
                )}
                <span
                  className="min-w-0 flex-1 truncate text-xs text-slate-700"
                  title={connectedItem?.fullStatement}
                >
                  {label}
                </span>
                {(!assoc.inline || storesInline || isRemoteTargetId(assoc.toFrameworkId) || assoc.toFrameworkId === activeFrameworkId) && (
                  <button
                    type="button"
                    className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-600 focus:outline-none"
                    onClick={() => {
                      if (assoc.inline) removeInlineAlignment(assoc.id)
                      else removePendingAssociation(assoc.id)
                      if (popoverAssociations.length <= 1) setPopover(null)
                    }}
                    title="Remove association"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Add framework modal */}
      {isAddModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
          onClick={() => setIsAddModalOpen(false)}
        >
          <div
            className="w-[420px] max-h-[520px] overflow-hidden rounded-2xl border border-black/10 bg-white shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="shrink-0 border-b border-black/10 px-4 py-3">
              <p className="text-sm font-semibold text-slate-800">Add Target Framework</p>
              <p className="mt-0.5 text-xs text-slate-500">
                Select a framework to add to the crosswalk panel.
              </p>
              {cge && (
                <div className="mt-3 flex gap-1 rounded-lg bg-slate-100 p-0.5 text-xs" role="tablist">
                  {([['server', 'This server'], ['cge', 'CASE Global']] as const).map(([source, label]) => (
                    <button
                      key={source}
                      type="button"
                      role="tab"
                      aria-selected={addModalSource === source}
                      onClick={() => setAddModalSource(source)}
                      className={`flex-1 rounded-md px-2 py-1 font-medium ${addModalSource === source ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="flex-1 overflow-y-auto p-2">
              {cge && addModalSource === 'cge' ? (
                <CgeTargetSearch tenantId={cge.tenantId} api={cge.api} onAdd={handleAddCgeTarget} />
              ) : addableLocalFrameworks.length === 0 && addableServerFrameworks.length === 0 ? (
                <p className="px-3 py-6 text-center text-sm text-slate-400">
                  All available frameworks have already been added.
                </p>
              ) : (
                <>
                  {addableLocalFrameworks.map((fw) => {
                    const isSelf = fw.id === activeFrameworkId
                    return (
                      <button
                        key={fw.id}
                        type="button"
                        onClick={() => { void handleAddTarget(fw.id) }}
                        className="flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-slate-50"
                      >
                        <span className="flex-1 min-w-0">
                          <span className="block truncate text-sm font-medium text-slate-700">
                            {fw.cfDocument.title}
                          </span>
                          <span className="block truncate text-xs text-slate-400">
                            {isSelf ? 'This framework — create associations within it' : fw.cfDocument.publisher}
                          </span>
                        </span>
                      </button>
                    )
                  })}
                  {addableServerFrameworks.length > 0 && addableLocalFrameworks.length > 0 && (
                    <div className="my-1 border-t border-black/5" />
                  )}
                  {addableServerFrameworks.map((fw) => (
                    <button
                      key={fw.id}
                      type="button"
                      onClick={() => { void handleAddTarget(fw.id) }}
                      className="flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-slate-50"
                    >
                      <span className="flex-1 min-w-0">
                        <span className="block truncate text-sm font-medium text-slate-700">{fw.title}</span>
                        <span className="block text-xs text-slate-400">
                          {cge?.cachedFrameworkIds.has(fw.id) ? 'CASE Global (read-only copy)' : 'From server'}
                        </span>
                      </span>
                    </button>
                  ))}
                </>
              )}
            </div>
            <div className="shrink-0 border-t border-black/10 px-4 py-3 flex justify-end">
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="rounded-lg border border-black/10 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 focus:outline-none"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  )
}
