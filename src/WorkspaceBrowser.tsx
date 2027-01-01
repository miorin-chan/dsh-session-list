/**
 * Adapted from @deepseek-ai/dsh-client-ui-workspace 0.2.2-rc.5,
 * src/client/rows/WorkspaceBrowser.tsx (WorkspaceBrowser, SessionTree, FlatList).
 * Copyright (c) 2026 DeepSeek. See THIRD-PARTY-NOTICES.md.
 *
 * Based on @miorin/dsh-watched-sessions d14560c, src/client/upstream/WorkspaceBrowser.tsx.
 * Static imports below use @deepseek-ai/dsh-client-ui-workspace 0.4.0-alpha.1.
 * The import paths and names identify the upstream files and symbols. The host
 * owns the picker factory, menus, store, and actions. Only row derivation sees
 * the temporary archive projection. Ordering and search use the full catalog.
 */
import {
  createContext, memo, type ComponentProps, type CSSProperties, type ReactNode, useCallback, useContext, useEffect,
  useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
} from 'react'
import clsx from 'clsx'
import { WorkspaceDialogs } from '@deepseek-ai/dsh-client-ui-workspace/src/client/rows/WorkspaceDialogs.tsx'
import {
  AnimatedRows, HoverCardGroup, IconArchiveCheckOutlineRegular, IconArchiveOffOutlineRegular, IconArchiveOutlineRegular,
  IconChevronsUpDownOutlineRegular, IconClockOutlineRegular, IconCloseFillRegular,
  IconFlatListOutlineRegular, IconFolderCloseRegular, IconProjectAddOutlineRegular,
  IconQueueOutlineRegular, IconSearchOutlineRegular, IconSlidersTwoOutlineRegular,
  IconWorkspaceTreeOutlineRegular, Menu, relativeTime, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceId, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { workspaceDisplayTitle } from '@deepseek-ai/dsh-api-workspace-controller/default-workspace'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import type { WorkspaceBrowserProps } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { ArchivedFilter, SessionNode, SessionOrderBy, SessionRowState } from '@deepseek-ai/dsh-client-ui-workspace/src/client/tree.ts'
import {
  currentRowSessionId, deriveFlat, deriveGroups, deriveSearchResults, matchSessionMetadata, orderByRecency, owningGroupKey,
  owningParentFolder, pinCurrentBlank, reconcileManualOrder, sessionMemberIds, sessionSearchIndex, UNGROUPED_KEY,
} from '@deepseek-ai/dsh-client-ui-workspace/src/client/tree.ts'
import { ProjectRowItem, SessionNodeItem } from '@deepseek-ai/dsh-client-ui-workspace/src/client/rows/Rows.tsx'
import { SearchResultItem } from '@deepseek-ai/dsh-client-ui-workspace/src/client/rows/SearchResultItem.tsx'
import type { SessionSearchItem } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionGroupBy } from '@deepseek-ai/dsh-client-ui-workspace/src/client/stores.ts'
import css from '@deepseek-ai/dsh-client-ui-workspace/src/client/rows/WorkspaceBrowser.module.css'
import { type archiveSource, displayRows, noSelection, visibleArchive } from './archive'
import { ARCHIVE_FOLLOW, ARCHIVE_READ } from './archive-service'
import type { ConversationCatalog } from './contract'
import {
  emptyCatalog, mixGroups, mixRows, mixSearch, projectConversations, type BrowserGroup, type BrowserRow, type Conversations,
} from './conversations'
import { ConversationRowItem } from './ConversationRow'
import { hasSession } from './row-slots'
import { excludeWatchedGroups, ordinaryCurrent, type OrdinaryListScopeSource } from './ordinary-list-scope'
import { type ListSection, type SectionState } from './section'
import {
  INITIAL_SEARCH_LANES, mergeSearchPages, runSearchLanes, searchFeedback, updateSearchLanes, type HistorySearch,
} from './sidebar-search'

// @deepseek-ai/dsh-client-ui-workspace 0.2.2-rc.5, src/client/stores.ts: FLAT_SESSION_ORDER_KEY.
const FLAT_SESSION_ORDER_KEY = '__flat_session_order__'

export type BrowserProps = WorkspaceBrowserProps & {
  searchHistory: HistorySearch
  searchTimedOut: () => string
  ordinaryListScope: OrdinaryListScopeSource
  archive: ReturnType<typeof archiveSource>
  catalog?: ConversationCatalog
  section: ListSection
  renderSectionSlot: WorkspaceBrowserProps['renderSlot']
}

// Native rows use row.archived in the hover card and the toast key for aria-description.
const ArchiveLabel = createContext<string | undefined>(undefined)
function ArchivedRow(props: ComponentProps<typeof SessionNodeItem> | ComponentProps<typeof SearchResultItem>) {
  const label = useContext(ArchiveLabel)
  const row = 'node' in props ? props.node : props.result
  const readable = props.useSessionAccess(row.id, ARCHIVE_READ)
  const followable = props.useSessionAccess(row.id, ARCHIVE_FOLLOW)
  const t: BrowserProps['t'] = label && readable && followable && !('blank' in row && row.blank)
    ? (key, params) => key === 'row.archived' || key === 'toast.archivedNotOpenable' ? label : props.t(key, params)
    : props.t
  return 'node' in props ? <SessionNodeItem {...props} t={t} /> : <SearchResultItem {...props} t={t} />
}

type SessionRowProps = Omit<ComponentProps<typeof SessionNodeItem>, 'currentId' | 'drag'> & {
  selected: boolean
  /** The account whose order a drag of this row changes. */
  accountKey: string
  /** A compatible row is being dragged, so this one accepts a drop. */
  dropActive: boolean
  dropMarker: 'before' | 'after' | null
  dragHandlers: SessionDragHandlers
}

function sameFields(left: object, right: object): boolean {
  const fields = Object.entries(left)
  return fields.length === Object.keys(right).length
    && fields.every(([key, value]) => Object.hasOwn(right, key) && Object.is(value, right[key as keyof typeof right]))
}

/**
 * Every list update derives new nodes and reads the clock again, although most rows look the same afterwards.
 * Compare what a row shows: the fields of its node, with the timestamp read as an age. Other props compare by identity.
 * That covers a language switch, for which the host passes a new `t`
 * (@deepseek-ai/dsh-client-ui-renderer 0.4.0-alpha.1, src/client/scoped-slots.tsx, localeSeat).
 */
function sameSessionRow(
  { node: { updatedAt, ...node }, now, ...props }: SessionRowProps,
  { node: { updatedAt: nextUpdatedAt, ...nextNode }, now: nextNow, ...nextProps }: SessionRowProps,
): boolean {
  return sameFields(node, nextNode) && sameFields(props, nextProps)
    && sameFields(relativeTime(updatedAt, now), relativeTime(nextUpdatedAt, nextNow))
}

/** Slots, menus and access checks subscribe on their own, so they stay live inside a row that skips an update. */
const SessionRow = memo(function SessionRow(
  { selected, accountKey, dropActive, dropMarker, dragHandlers, ...props }: SessionRowProps,
) {
  const { node } = props
  const Row = node.archived ? ArchivedRow : SessionNodeItem
  return (
    <Row
      {...props}
      currentId={selected ? node.id : undefined}
      drag={{
        active: dropActive,
        marker: dropMarker,
        start: () => { dragHandlers.start(node, accountKey) },
        hover: (half) => { dragHandlers.hover(node, half) },
        drop: (half) => { dragHandlers.drop(node, half) },
        end: (claimed) => { dragHandlers.end(node, claimed) },
      }}
    />
  )
}, sameSessionRow)

/**
 * Column slide length (--ds-transition-duration-slow): rail-search focus waits it out —
 * focus() forces a synchronous layout and would jank the slide.
 */
const EXPAND_SLIDE_MS = 300
/** Pause between the latest keystroke and a Host content-search request. */
const SEARCH_DEBOUNCE_MS = 250
/** `session.search` wire bound, measured in JavaScript UTF-16 code units. */
const SEARCH_QUERY_MAX_CODE_UNITS = 500
/** Non-blank Session rows visible per Workspace while no Session raises its watermark. */
const SESSION_WATERMARK_BASE = 5
/** Highest watermark that attention-bearing Sessions raise automatically; Show more and search reveals may exceed it. */
const SESSION_WATERMARK_AUTO_MAX = 50

/** Show the blank row plus the first `watermark` non-blank rows, in list order. */
function watermarkRows(sessions: readonly BrowserRow[], watermark: number): {
  rows: readonly BrowserRow[]
  hiddenCount: number
} {
  let count = 0
  const rows = sessions.filter((session) => {
    if (!('item' in session) && session.blank) return true
    count += 1
    return count <= watermark
  })
  return { rows, hiddenCount: sessions.length - rows.length }
}

/**
 * Smallest watermark that covers every non-blank row within the automatic maximum that is running, has a running
 * child, awaits the user, carries an unread completion, or is current, and the reveal target at any position.
 */
function requiredWatermark(
  sessions: readonly BrowserRow[],
  current: string | undefined,
  revealSessionId: string | undefined,
): number {
  let index = 0
  let required = 0
  for (const session of sessions) {
    if (!('item' in session) && session.blank) continue
    index += 1
    const active = 'item' in session
      ? session.item.state === 'running' || session.item.state === 'approval' || session.item.draft
      : session.running || session.runningSubagentCount > 0 || session.pendingInteraction !== undefined || session.completed
    const attention = index <= SESSION_WATERMARK_AUTO_MAX && (active || session.id === current)
    if (attention || session.id === revealSessionId) required = index
  }
  return required
}

/** Raise each listed group's watermark to its requirement; returns `marks` itself when nothing rises. */
function raiseWatermarks(
  marks: Readonly<Record<string, number>>,
  required: ReadonlyMap<string, number>,
): Readonly<Record<string, number>> {
  let raised = marks
  for (const [key, watermark] of required) {
    if (watermark > (raised[key] ?? SESSION_WATERMARK_BASE)) raised = { ...raised, [key]: watermark }
  }
  return raised
}

/** Keep controlled input and RPC payload inside the session.search wire contract. */
function sanitizeSearchQuery(value: string): string {
  const withoutNul = value.replaceAll('\0', '')
  if (withoutNul.length <= SEARCH_QUERY_MAX_CODE_UNITS) return withoutNul
  let end = SEARCH_QUERY_MAX_CODE_UNITS
  const last = withoutNul.charCodeAt(end - 1)
  const next = withoutNul.charCodeAt(end)
  if (last >= 0xD800 && last <= 0xDBFF && next >= 0xDC00 && next <= 0xDFFF) end--
  return withoutNul.slice(0, end)
}

/**
 * Accept the native drag at document level while a row drag is active: row
 * hover still owns the insertion marker, and releasing outside the list must
 * not be rendered as a rejected drop before dragend commits that last marker.
 */
function useNativeDragAcceptance(active: boolean): void {
  useEffect(() => {
    if (!active) return
    const acceptDrag = (event: DragEvent): void => {
      event.preventDefault()
      if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'move'
    }
    const acceptDrop = (event: DragEvent): void => { event.preventDefault() }
    document.addEventListener('dragover', acceptDrag)
    document.addEventListener('drop', acceptDrop)
    return () => {
      document.removeEventListener('dragover', acceptDrag)
      document.removeEventListener('drop', acceptDrop)
    }
  }, [active])
}

/** Grouping, ordering, and archived-filter menu; own open state so it resets with the wide chrome. */
function ViewOptionsMenu({ groupBy, orderBy, archivedFilter, onGroupPick, onOrderPick, onArchivedFilterPick, t }: {
  groupBy: SessionGroupBy
  orderBy: SessionOrderBy
  archivedFilter: ArchivedFilter
  onGroupPick: (mode: SessionGroupBy) => void
  onOrderPick: (mode: SessionOrderBy) => void
  onArchivedFilterPick: (filter: ArchivedFilter) => void
  t: WorkspaceBrowserProps['t']
}) {
  const [open, setOpen] = useState(false)
  return (
    <Menu
      open={open}
      onClose={() => { setOpen(false) }}
      items={[
        { type: 'label' as const, id: 'group-by', text: t('groupBy.label') },
        { id: 'workspace', label: t('groupBy.workspace'), icon: <IconFolderCloseRegular /> },
        { id: 'workspace-tree', label: t('groupBy.workspaceTree'), icon: <IconWorkspaceTreeOutlineRegular /> },
        { id: 'flat', label: t('groupBy.flat'), icon: <IconFlatListOutlineRegular /> },
        { type: 'separator' as const, id: 'order-by-separator' },
        { type: 'label' as const, id: 'order-by', text: t('orderBy.label') },
        { id: 'manual', label: t('orderBy.manual'), icon: <IconChevronsUpDownOutlineRegular /> },
        { id: 'updated', label: t('orderBy.updated'), icon: <IconClockOutlineRegular /> },
        { type: 'separator' as const, id: 'archived-filter-separator' },
        { type: 'label' as const, id: 'filter-by', text: t('filterBy.label') },
        { id: 'hide-archived', label: t('viewOptions.hideArchived'), icon: <IconArchiveOffOutlineRegular /> },
        { id: 'show-archived', label: t('viewOptions.showArchived'), icon: <IconQueueOutlineRegular /> },
        { id: 'only-archived', label: t('viewOptions.onlyArchived'), icon: <IconArchiveCheckOutlineRegular /> },
      ]}
      selectedIds={[
        groupBy,
        orderBy,
        { default: 'hide-archived', show: 'show-archived', only: 'only-archived' }[archivedFilter],
      ]}
      onSelect={(id) => {
        if (id === 'workspace' || id === 'workspace-tree' || id === 'flat') onGroupPick(id)
        else if (id === 'manual' || id === 'updated') onOrderPick(id)
        else if (id === 'hide-archived') onArchivedFilterPick('default')
        else if (id === 'show-archived') onArchivedFilterPick('show')
        else if (id === 'only-archived') onArchivedFilterPick('only')
        setOpen(false)
      }}
      align="end"
      dense
      listClassName={css.viewOptionsMenu}
      // Portal: the section header clips overflow, so an in-place list would
      // be cut off at the header's bounds.
      portal
      anchor={(
        <Tooltip label={t('viewOptions.label')} side="bottom" delayMs={500} portal>
          <button
            type="button"
            className={clsx(css.iconButton, css.wide)}
            aria-label={t('viewOptions.label')}
            onClick={() => { setOpen(v => !v) }}
          >
            <IconSlidersTwoOutlineRegular />
          </button>
        </Tooltip>
      )}
    />
  )
}

/** In-flight root-row drag: source identity plus the current insert marker. */
interface DragState {
  /** Workspace id, or {@link UNGROUPED_KEY} for the browser-local loose-session account. */
  accountKey: string
  sessionId: SessionNode['id']
  /** Source row was pinned at drag start; drop targets share the pinned block. */
  pinned: boolean
  /** Row the marker sits on and which half (insert above/below it). */
  over: { id: SessionNode['id']; half: 'before' | 'after' } | null
}

/** Apply a visible drop to the complete account without removing hidden members. */
function sessionDragOrder(
  order: readonly SessionId[],
  rendered: readonly BrowserRow[],
  drag: DragState,
  over: NonNullable<DragState['over']>,
): SessionId[] | undefined {
  const rows = rendered.filter((row): row is SessionNode => !('item' in row))
  const source = rows.find(row => row.id === drag.sessionId)
  const target = rows.find(row => row.id === over.id)
  if (source === undefined || target === undefined || source.blank
    || source.pinned !== drag.pinned || target.pinned !== drag.pinned
    || source.id === target.id || !order.includes(source.id)) return
  const section = rows.filter(row => row.pinned === drag.pinned)
  const sourceIndex = section.findIndex(row => row.id === source.id)
  const withoutSource = section.filter(row => row.id !== source.id)
  const insertAt = withoutSource.findIndex(row => row.id === target.id) + (over.half === 'after' ? 1 : 0)
  if (insertAt === sourceIndex) return
  const next = order.filter(id => id !== source.id)
  const targetIndex = next.indexOf(target.id)
  if (targetIndex === -1) return
  next.splice(targetIndex + (over.half === 'after' ? 1 : 0), 0, source.id)
  return pinCurrentBlank(next, rows.find(row => row.blank)?.id)
}

interface SessionDragHandlers {
  start(node: SessionNode, accountKey: string): void
  hover(node: SessionNode, half: 'before' | 'after'): void
  drop(node: SessionNode, half: 'before' | 'after'): void
  end(node: SessionNode, claimed: boolean): void
}

/**
 * The session drag of one list. A row that skips an update keeps the handlers of its last render, so every row shares
 * these, which read the marker, order and watched section of the latest update.
 * @param place - save the order for a settled drop.
 */
function useSessionDrag(
  watchDrag: SectionState['drag'],
  place: (drag: DragState, over: NonNullable<DragState['over']>) => void,
): readonly [DragState | null, SessionDragHandlers] {
  // Transient drag marker state; the selected mode owns the resulting order.
  const [drag, setDrag] = useState<DragState | null>(null)
  const committed = useRef(false)
  const latest = useRef({ drag, watchDrag, place })
  useLayoutEffect(() => { latest.current = { drag, watchDrag, place } })
  const handlers = useMemo<SessionDragHandlers>(() => {
    const target = (node: SessionNode, half: 'before' | 'after') => ({ id: node.id, half: node.blank ? 'after' as const : half })
    const commit = (active: DragState, over: NonNullable<DragState['over']>): void => {
      if (committed.current) return
      committed.current = true
      setDrag(null)
      latest.current.place(active, over)
    }
    return {
      start(node, accountKey) {
        committed.current = false
        setDrag({ accountKey, sessionId: node.id, pinned: node.pinned, over: null })
        latest.current.watchDrag?.beginList(node.id, () => { setDrag(null) })
      },
      hover(node, half) {
        setDrag(active => active === null ? active : { ...active, over: target(node, half) })
      },
      drop(node, half) {
        const active = latest.current.drag
        if (active !== null) commit(active, target(node, half))
      },
      end(node, claimed) {
        const active = latest.current.drag
        const allowFallback = latest.current.watchDrag?.endList(node.id) ?? true
        if (!claimed && allowFallback && active?.over) commit(active, active.over)
        else setDrag(null)
        committed.current = false
      },
    }
  }, [])
  return [drag, handlers]
}

/** In-flight Workspace-row drag: source identity plus the current marker. */
interface WorkspaceDragState {
  workspaceId: WorkspaceId
  over: { id: WorkspaceId; half: 'before' | 'after' } | null
}

/** Resolve an insertion side across the Workspace header, descendants, and Sessions. */
function workspaceGroupHalf(e: { clientY: number; currentTarget: HTMLElement }): 'before' | 'after' {
  const rect = e.currentTarget.getBoundingClientRect()
  return e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
}

type SessionTreeProps = Pick<
  WorkspaceBrowserProps,
  'useSessionStatus' | 'startSession' | 'open' | 'renderFactorySlot' | 'useContextMenuOpener' | 'useContextMenu'
  | 'insertWorkspaceBefore' | 't' | 'usePanelInfo'
  | 'useSessionAccess' | 'useWorkspaceAccess'
> & PropsRenderSlots<
  | 'sidebar.workspaces.session.row.action'
  | 'sidebar.session.row.trailing'
  | 'sidebar.session.row.leading'
  | 'sidebar.session.row.hover'
> & {
  shortcuts: readonly import('@deepseek-ai/dsh-client-shortcuts/client').ShortcutCatalogEntry[]
  /** Always-mounted Session list snapshot. */
  list: SessionListState
  /** Host account home for POSIX hover-path abbreviation. */
  home?: string | undefined
  /** Workspaces in Host group order with browser-projected Session order. */
  workspaces: readonly WorkspaceView[]
  /** Browser-projected order for Sessions outside every Workspace. */
  ungroupedSessionIds: readonly SessionId[]
  /** Whether the current Workspace stream has a complete Host baseline. */
  workspaceReady: boolean
  /** Grouping, ordering, and filter changes replace the view without row motion. */
  animationResetKey: string
  /** Nest Workspaces under their nearest registered ancestors. */
  nestWorkspaces: boolean
  /** Explicit persisted group expansion, including descendants in tree mode. */
  groupExpansion: Readonly<Record<string, boolean>>
  /** Persist one Workspace group's expansion. */
  setGroupExpanded: (key: string, expanded: boolean) => void
  /** Save a drag order and select Manual. */
  setSessionOrder: (accountKey: string, order: readonly string[]) => void
  /** Registry-global pin and archive sets plus the archived-visibility choice. */
  rowState: SessionRowState
  excluded: ReadonlySet<SessionId>
  watchDrag: SectionState['drag']
  conversations: Conversations
  saved?: Readonly<Record<string, readonly string[]>>
  viewingNativeId: SessionId | null
  /** Switch the archived filter back to the default hide-archived view. */
  onLeaveArchivedOnly: () => void
  /** Open the rename dialog from a row title double-click. */
  onSessionRenameRequest: (sessionId: SessionNode['id'], currentTitle: string) => void
  /** A panel or search target awaiting a single scroll into view. */
  revealSessionId?: string
  /** Acknowledge that the chosen Session row has been revealed. */
  onSessionRevealed: (sessionId: string) => void
}

/** The list-empty placeholder — a glyph over the text; the archived-only view names its filter and offers the way back. */
function EmptySessions({ rowState, onLeaveArchivedOnly, t }: Pick<SessionTreeProps, 'rowState' | 'onLeaveArchivedOnly' | 't'>) {
  const archivedOnly = rowState.archivedFilter === 'only'
  return (
    <div className={css.emptyState} data-row-key="empty">
      {archivedOnly ? <IconArchiveOutlineRegular size={24} /> : <IconQueueOutlineRegular size={24} />}
      <div>{archivedOnly ? t('empty.noneArchived') : t('empty.none')}</div>
      {archivedOnly && (
        <button type="button" className={css.emptyAction} onClick={onLeaveArchivedOnly}>
          {t('empty.viewOthers')}
        </button>
      )}
    </div>
  )
}

/** The scrolling session tree; unmounting drops the sessions subscription and the session watermarks. */
function SessionTree({
  list, useSessionStatus, startSession, open, workspaces, ungroupedSessionIds,
  rowState, excluded, watchDrag, conversations, saved, viewingNativeId, onLeaveArchivedOnly,
  workspaceReady, animationResetKey, usePanelInfo, useSessionAccess, useWorkspaceAccess,
  onSessionRenameRequest,
  renderSlot, renderFactorySlot, useContextMenuOpener, useContextMenu,
  insertWorkspaceBefore,
  nestWorkspaces, groupExpansion, setGroupExpanded,
  setSessionOrder, home, t,
  revealSessionId, onSessionRevealed, shortcuts,
}: SessionTreeProps) {
  const panelActive = usePanelInfo(info => info.activePanelId !== null)
  const statuses = useSessionStatus(s => s)
  const main = currentRowSessionId(list)
  const nativeCurrent = viewingNativeId ?? ordinaryCurrent(main, excluded, panelActive)
  const viewingId = conversations.current?.id ?? viewingNativeId
  const current = viewingId ?? nativeCurrent
  const revealGroup = revealSessionId === undefined || !workspaceReady
    ? undefined
    : conversations.current?.group ?? workspaces.find(workspace => workspace.sessionIds.some(id => id === revealSessionId))?.workspaceId ?? UNGROUPED_KEY
  const revealSession = useCallback((node: SessionNode): void => { onSessionRevealed(node.id) }, [onSessionRevealed])
  // Per-group raised watermarks; an absent key means the base watermark.
  const [storedWatermarks, setStoredWatermarks] = useState<Readonly<Record<string, number>>>({})
  // Advances on user-driven watermark changes so AnimatedRows settles them; automatic raises animate.
  const [watermarkMotionKey, setWatermarkMotionKey] = useState(0)
  const [workspaceDrag, setWorkspaceDrag] = useState<WorkspaceDragState | null>(null)
  const workspaceDropCommitted = useRef(false)
  const currentGroup = !workspaceReady ? undefined : conversations.current?.group
    ?? (nativeCurrent === undefined ? undefined : owningGroupKey(workspaces, nativeCurrent))
  useEffect(() => {
    if (viewingId || current === undefined || currentGroup === undefined || Object.hasOwn(groupExpansion, currentGroup)) return
    setGroupExpanded(currentGroup, true)
  }, [current, currentGroup, setGroupExpanded, groupExpansion, viewingId])
  const parents = useMemo(() => {
    if (!nestWorkspaces) return new Map<string, WorkspaceId | undefined>()
    const keysByPath = new Map(workspaces.map(workspace => [workspace.path, workspace.workspaceId]))
    const paths = [...keysByPath.keys()]
    return new Map<string, WorkspaceId | undefined>(workspaces.map((workspace) => {
      const path = owningParentFolder(workspace.path, paths)
      return [workspace.workspaceId, path === undefined ? undefined : keysByPath.get(path)]
    }))
  }, [nestWorkspaces, workspaces])
  const currentAncestors = useMemo(() => {
    const keys = new Set<string>()
    for (let key = currentGroup === undefined ? undefined : parents.get(currentGroup); key !== undefined; key = parents.get(key)) {
      keys.add(key)
    }
    return keys
  }, [currentGroup, parents])
  // A user can fold a temporarily opened branch. Never persist the automatic expansion.
  const [folds, setFolds] = useState(() => ({ id: viewingId, keys: new Set<string>() }))
  if (folds.id !== viewingId) setFolds({ id: viewingId, keys: new Set() })
  const expandedGroups = useMemo(() => {
    const ancestorKeys = new Set<string | undefined>(parents.values())
    return [...workspaces.map(workspace => workspace.workspaceId), UNGROUPED_KEY]
      .filter(key => {
        if (viewingId && (key === currentGroup || currentAncestors.has(key)) && !folds.keys.has(key)) return true
        return groupExpansion[key] ?? ancestorKeys.has(key)
      })
  }, [groupExpansion, parents, workspaces, currentGroup, currentAncestors, viewingId, folds])
  const groups = useMemo(() => {
    const nativeGroups = deriveGroups(list, workspaces, rowState, statuses, {
      expandedGroups,
      ungroupedOrder: ungroupedSessionIds,
    })
    // Filter rendered groups before calculating watermarks. Keep the complete
    // accounts for normal reordering so unpinning restores the saved position.
    const groups = excludeWatchedGroups(nativeGroups, workspaces, excluded, main)
    return mixGroups(groups, conversations, expandedGroups, saved).map(group => group.containsCurrent === (group.key === currentGroup)
      ? group : { ...group, containsCurrent: group.key === currentGroup })
  }, [list, workspaces, rowState, statuses, expandedGroups, ungroupedSessionIds, excluded, main, currentGroup, conversations, saved])
  useEffect(() => {
    if (viewingId) return
    for (let key = revealGroup; key !== undefined; key = parents.get(key)) {
      if (groupExpansion[key] === false || (key === revealGroup && groupExpansion[key] !== true)) {
        setGroupExpanded(key, true)
      }
    }
  }, [groupExpansion, parents, revealGroup, setGroupExpanded, viewingId])
  const baselines = new Map(groups.map(group => [group.key, Math.max(SESSION_WATERMARK_BASE, requiredWatermark(
    group.rows,
    current,
    viewingId ?? (group.key === revealGroup ? revealSessionId : undefined),
  ))]))
  const foldedKeys = new Set(groups.filter(group => !group.expanded).map(group => group.key))
  const underFoldedAncestor = (key: string): boolean => {
    for (let owner = parents.get(key); owner !== undefined; owner = parents.get(owner)) {
      if (foldedKeys.has(owner)) return true
    }
    return false
  }
  // A group hidden by a folded ancestor keeps its own expansion and rows but must not raise its watermark.
  const requiredWatermarks = new Map([...baselines].filter(([key]) => !underFoldedAncestor(key)))
  const sessionWatermarks = raiseWatermarks(storedWatermarks, requiredWatermarks)
  // Raising during render keeps the watermark monotonic without committing a lower frame first.
  if (!viewingId && sessionWatermarks !== storedWatermarks) {
    setStoredWatermarks(marks => raiseWatermarks(marks, requiredWatermarks))
  }
  const dropWatermarks = (drop: (key: string) => boolean): void => {
    if (!Object.keys(storedWatermarks).some(drop)) return
    setStoredWatermarks(marks => Object.fromEntries(Object.entries(marks).filter(([key]) => !drop(key))))
    setWatermarkMotionKey(key => key + 1)
  }
  const withinGroup = (key: string, root: string): boolean => {
    for (let owner: string | undefined = key; owner !== undefined; owner = parents.get(owner)) {
      if (owner === root) return true
    }
    return false
  }
  const now = Date.now()
  const [drag, dragHandlers] = useSessionDrag(watchDrag, (activeDrag, over) => {
    const group = groups.find(candidate => candidate.key === activeDrag.accountKey)
    if (group === undefined) return
    if (over.id === activeDrag.sessionId) return
    const accountSessionIds = activeDrag.accountKey === UNGROUPED_KEY
      ? ungroupedSessionIds
      : workspaces.find(workspace => workspace.workspaceId === activeDrag.accountKey)?.sessionIds
    if (accountSessionIds === undefined) return
    const renderedSessions = watermarkRows(group.rows, sessionWatermarks[group.key] ?? SESSION_WATERMARK_BASE).rows
    const nextOrder = sessionDragOrder(accountSessionIds, renderedSessions, activeDrag, over)
    if (nextOrder !== undefined) setSessionOrder(activeDrag.accountKey, nextOrder)
  })
  const nativeDragActive = drag !== null || workspaceDrag !== null
  useNativeDragAcceptance(nativeDragActive)
  const commitWorkspaceDrag = (
    activeDrag: WorkspaceDragState,
    over: NonNullable<WorkspaceDragState['over']>,
  ): void => {
    if (workspaceDropCommitted.current) return
    workspaceDropCommitted.current = true
    setWorkspaceDrag(null)
    const owner = parents.get(activeDrag.workspaceId)
    const siblings = workspaces.filter(workspace => parents.get(workspace.workspaceId) === owner)
    const rowIndex = siblings.findIndex(workspace => workspace.workspaceId === over.id)
    if (rowIndex === -1) return
    const anchor = over.half === 'before' ? over.id : siblings[rowIndex + 1]?.workspaceId
    if (anchor === activeDrag.workspaceId) return
    const sourceIndex = siblings.findIndex(workspace => workspace.workspaceId === activeDrag.workspaceId)
    const anchorIndex = anchor === undefined
      ? siblings.length
      : siblings.findIndex(workspace => workspace.workspaceId === anchor)
    if (sourceIndex !== -1 && (anchorIndex === sourceIndex || anchorIndex === sourceIndex + 1)) return
    insertWorkspaceBefore(activeDrag.workspaceId, anchor).catch((reason: unknown) => {
      console.warn('workspace reorder rejected:', reason)
    })
  }
  const childrenByParent = useMemo(() => {
    const rendered = new Set(groups.map(group => group.key))
    const children = new Map<string | undefined, BrowserGroup[]>()
    for (const group of groups) {
      // The archived-only view drops empty groups, so an ancestor may be
      // absent; nest under the nearest rendered one.
      let parent = parents.get(group.key)
      while (parent !== undefined && !rendered.has(parent)) parent = parents.get(parent)
      const siblings = children.get(parent)
      if (siblings === undefined) children.set(parent, [group])
      else siblings.push(group)
    }
    return children
  }, [groups, parents])
  const rootGroups = childrenByParent.get(undefined) ?? []
  const workspaceDropAtListStart = rootGroups[0]?.workspaceId !== undefined
    && workspaceDrag?.over?.id === rootGroups[0].workspaceId
    && workspaceDrag.over.half === 'before'

  const empty = groups.length === 0 && excluded.size === 0
  const rowKeys: string[] = empty ? ['empty'] : []
  const renderGroup = (group: BrowserGroup, depth: number): ReactNode => {
    const workspaceId = group.workspaceId
    const children = childrenByParent.get(group.key) ?? []
    const compatibleDrag = workspaceDrag !== null && parents.get(workspaceDrag.workspaceId) === parents.get(group.key)
    const watermark = sessionWatermarks[group.key] ?? SESSION_WATERMARK_BASE
    const collapsed = watermarkRows(group.rows, baselines.get(group.key) ?? SESSION_WATERMARK_BASE)
    const visible = watermarkRows(group.rows, watermark)
    const sessionsExpanded = visible.hiddenCount === 0
    rowKeys.push(`workspace:${group.key}`)
    const childRows = group.expanded ? children.map(child => renderGroup(child, depth + 1)) : []
    const sessions = visible.rows
    for (const node of sessions) rowKeys.push(`session:${node.id}`)
    if (collapsed.hiddenCount > 0) rowKeys.push(`overflow:${group.key}`)
    const workspaceMarker = workspaceId !== undefined && workspaceDrag?.over?.id === workspaceId
      ? workspaceDrag.over.half
      : null
    const workspaceDragProps = workspaceId === undefined ? undefined : {
      start: () => {
        workspaceDropCommitted.current = false
        setWorkspaceDrag({ workspaceId, over: null })
      },
      end: () => {
        if (workspaceDrag?.over !== null && workspaceDrag?.over !== undefined) {
          commitWorkspaceDrag(workspaceDrag, workspaceDrag.over)
        } else {
          setWorkspaceDrag(null)
        }
        workspaceDropCommitted.current = false
      },
    }
    const hoverWorkspace = workspaceId === undefined || !compatibleDrag
      ? undefined
      : (half: 'before' | 'after') => {
        setWorkspaceDrag(active => active === null
          ? active
          : { ...active, over: { id: workspaceId, half } })
      }
    const dropWorkspace = workspaceId === undefined || !compatibleDrag
      ? undefined
      : (half: 'before' | 'after') => {
        commitWorkspaceDrag(workspaceDrag, { id: workspaceId, half })
      }
    return (
    // Group section: header, descendant Workspaces, and own Session rows. The
    // inter-group breathing room is the section's own margin
    // (WorkspaceBrowser.module.css).
      <div
        key={group.key}
        style={{ '--dsh-workspace-indent': `${depth * 12}px` } as CSSProperties}
        className={clsx(
          css.groupSection,
          workspaceMarker === 'before' && css.workspaceDropBefore,
          workspaceMarker === 'after' && css.workspaceDropAfter,
        )}
        onDragOver={workspaceDrag === null
          ? undefined
          : (e) => {
            e.preventDefault()
            if (hoverWorkspace === undefined && parents.get(group.key) !== undefined) return
            e.stopPropagation()
            if (hoverWorkspace === undefined) {
              e.dataTransfer.dropEffect = 'none'
              if (workspaceDrag.over !== null) setWorkspaceDrag({ ...workspaceDrag, over: null })
            } else {
              e.dataTransfer.dropEffect = 'move'
              hoverWorkspace(workspaceGroupHalf(e))
            }
          }}
        onDrop={workspaceDrag === null
          ? undefined
          : (e) => {
            e.preventDefault()
            if (dropWorkspace === undefined && parents.get(group.key) !== undefined) return
            e.stopPropagation()
            if (dropWorkspace === undefined) {
              workspaceDropCommitted.current = true
              setWorkspaceDrag(null)
            } else {
              dropWorkspace(workspaceGroupHalf(e))
            }
          }}
      >
        <ProjectRowItem
          newShortcut={shortcuts.find(row => row.id === 'session.new')}
          group={group}
          renderFactorySlot={renderFactorySlot} useContextMenu={useContextMenu} useContextMenuOpener={useContextMenuOpener}
          useWorkspaceAccess={useWorkspaceAccess}
          containsCurrentDescendant={currentAncestors.has(group.key)}
          home={home}
          t={t}
          onToggle={() => {
            if (group.expanded) dropWatermarks(key => withinGroup(key, group.key))
            if (viewingId && group.expanded) setFolds({ id: viewingId, keys: new Set(folds.keys).add(group.key) })
            setGroupExpanded(group.key, !group.expanded)
          }}
          onCreate={(workspaceId) => {
            setGroupExpanded(group.key, true)
            startSession(workspaceId)
          }}
          drag={workspaceDragProps}
        />
        {childRows.length > 0 && (
          <div role="group">
            {childRows}
          </div>
        )}
        {sessions.map((node) => {
          if ('item' in node) return <ConversationRowItem key={node.id} row={node} source={conversations.source}
            selected={node.id === current} t={t} onReveal={node.id === revealSessionId ? onSessionRevealed : undefined} />
          // Session drag never leaves its browser-local account, and pinned
          // rows reorder only within their leading pinned block.
          const sameGroupDrag = drag !== null && drag.accountKey === group.key
          return (
            <SessionRow
              key={node.id}
              node={node}
              selected={conversations.current === undefined && node.id === nativeCurrent}
              now={now}
              onOpen={open}
              onRenameRequest={onSessionRenameRequest}
              renderSlot={renderSlot}
              renderFactorySlot={renderFactorySlot} useContextMenu={useContextMenu}
              useContextMenuOpener={useContextMenuOpener}
              onReveal={node.id === revealSessionId && group.key === revealGroup
                ? revealSession
                : undefined}
              accountKey={group.key}
              dropActive={sameGroupDrag && drag.pinned === node.pinned}
              dropMarker={!watchDrag?.overTop && sameGroupDrag && drag.over?.id === node.id ? drag.over.half : null}
              dragHandlers={dragHandlers}
              home={home}
              useSessionAccess={useSessionAccess}
              t={t}
            />
          )
        })}
        {collapsed.hiddenCount > 0 && (
          <button
            type="button"
            className={css.sessionOverflowButton}
            data-row-key={`overflow:${group.key}`}
            aria-expanded={sessionsExpanded}
            onClick={() => {
              if (sessionsExpanded) {
                dropWatermarks(key => key === group.key)
                return
              }
              setStoredWatermarks(marks => ({
                ...marks,
                [group.key]: visible.hiddenCount <= SESSION_WATERMARK_BASE ? Infinity : watermark + SESSION_WATERMARK_BASE,
              }))
              setWatermarkMotionKey(key => key + 1)
            }}
          >
            {sessionsExpanded
              ? t('sessions.collapse')
              : t('sessions.expand', { n: visible.hiddenCount })}
          </button>
        )}
      </div>
    )
  }

  const groupRows = rootGroups.map(group => renderGroup(group, 0))
  return (
    <HoverCardGroup className={clsx(css.treeBody, css.wide)}>
      {workspaceDropAtListStart && <span className={css.listTopDropIndicator} aria-hidden="true" />}
      <AnimatedRows
        className={clsx(css.list, workspaceDropAtListStart && css.listTopDropActive)}
        role="tree"
        label={t('section.sessions')}
        rowKeys={rowKeys}
        ready={list.phase === 'ready' && workspaceReady && !nativeDragActive}
        resetKey={JSON.stringify([animationResetKey, watermarkMotionKey])}
      >
        {empty && (
          <EmptySessions rowState={rowState} onLeaveArchivedOnly={onLeaveArchivedOnly} t={t} />
        )}
        {groupRows}
      </AnimatedRows>
    </HoverCardGroup>
  )
}

/** The flat "In one list" body: every session is one draggable top-level row. */
function FlatList({
  list, sessionIds, rowState, excluded, watchDrag, onLeaveArchivedOnly, useSessionStatus, useSessionAccess, open, onSessionRenameRequest,
  usePanelInfo, setSessionOrder, workspaceReady, animationResetKey, viewingNativeId, conversations, saved,
  revealSessionId, onSessionRevealed, renderSlot, renderFactorySlot, useContextMenuOpener, useContextMenu, home, t,
}: Pick<
  SessionTreeProps,
  | 'useSessionStatus'
  | 'useSessionAccess'
  | 'open'
  | 'onSessionRenameRequest'
  | 'renderSlot'
  | 'renderFactorySlot' | 'useContextMenuOpener' | 'useContextMenu'
  | 'usePanelInfo'
  | 'setSessionOrder'
  | 'workspaceReady'
  | 'animationResetKey'
  | 'revealSessionId'
  | 'onSessionRevealed'
  | 'rowState'
  | 'excluded'
  | 'watchDrag'
  | 'viewingNativeId' | 'conversations' | 'saved'
  | 'onLeaveArchivedOnly'
  | 'home'
  | 't'
> & {
  list: SessionListState
  sessionIds: readonly SessionId[]
}) {
  const revealSession = useCallback((node: SessionNode): void => { onSessionRevealed(node.id) }, [onSessionRevealed])
  const panelActive = usePanelInfo(info => info.activePanelId !== null)
  const statuses = useSessionStatus(s => s)
  const rows = useMemo(
    () => mixRows(deriveFlat(list, sessionIds, rowState, statuses).filter(row => !excluded.has(row.id)),
      conversations.rows, saved?.[FLAT_SESSION_ORDER_KEY]),
    [list, sessionIds, rowState, statuses, excluded, conversations, saved],
  )
  const [drag, dragHandlers] = useSessionDrag(watchDrag, (activeDrag, over) => {
    const nextOrder = sessionDragOrder(sessionIds, rows, activeDrag, over)
    if (nextOrder !== undefined) setSessionOrder(FLAT_SESSION_ORDER_KEY, nextOrder)
  })
  useNativeDragAcceptance(drag !== null)
  const currentId = conversations.current ? undefined : viewingNativeId ?? ordinaryCurrent(currentRowSessionId(list), excluded, panelActive)
  const now = Date.now()
  const empty = rows.length === 0 && excluded.size === 0
  return (
    <HoverCardGroup className={clsx(css.treeBody, css.wide)}>
      <AnimatedRows
        className={clsx(css.list, css.flatList)}
        role="tree"
        label={t('section.sessions')}
        rowKeys={empty ? ['empty'] : rows.map(row => `session:${row.id}`)}
        ready={list.phase === 'ready' && workspaceReady && drag === null}
        resetKey={animationResetKey}
      >
        {empty && (
          <EmptySessions rowState={rowState} onLeaveArchivedOnly={onLeaveArchivedOnly} t={t} />
        )}
        {rows.map((node) => {
          if ('item' in node) return <ConversationRowItem key={node.id} row={node} source={conversations.source}
            selected={node.id === conversations.current?.id} t={t} onReveal={node.id === revealSessionId ? onSessionRevealed : undefined} />
          const active = drag !== null && drag.pinned === node.pinned
          return (
            <SessionRow
              key={node.id}
              node={node}
              selected={node.id === currentId}
              now={now}
              onOpen={open}
              onRenameRequest={onSessionRenameRequest}
              renderSlot={renderSlot}
              renderFactorySlot={renderFactorySlot} useContextMenu={useContextMenu}
              useContextMenuOpener={useContextMenuOpener}
              onReveal={node.id === revealSessionId
                ? revealSession
                : undefined}
              useSessionAccess={useSessionAccess}
              accountKey={FLAT_SESSION_ORDER_KEY}
              dropActive={active}
              dropMarker={!watchDrag?.overTop && active && drag.over?.id === node.id ? drag.over.half : null}
              dragHandlers={dragHandlers}
              home={home}
              t={t}
            />
          )
        })}
      </AnimatedRows>
    </HoverCardGroup>
  )
}

/** Local matches plus whichever remote lanes have settled for this query and archive filter. */
function SearchResults({
  useSessions,
  useSessionStatus,
  open,
  onUnarchive,
  workspaces,
  archivedSessionIds,
  archivedFilter,
  deletingSessionIds,
  query,
  searchSessions,
  searchHistory,
  resultLimit,
  searchRetryMs,
  searchRetryMaxMs,
  collapsed,
  usePanelInfo,
  useSessionAccess,
  renderSlot,
  home,
  t,
  searchTimedOut, viewingNativeId, conversations, onSearchPick,
}: Pick<BrowserProps, 'useSessions' | 'useSessionStatus' | 'open' | 't' | 'usePanelInfo' | 'useSessionAccess'
  | 'searchSessions' | 'searchHistory' | 'searchTimedOut' | 'renderSlot'> & {
  viewingNativeId: SessionId | null
  conversations: Conversations
  onSearchPick: () => void
  workspaces: readonly WorkspaceView[]
  archivedSessionIds: readonly SessionNode['id'][]
  /** Search matches follow the archived filter selected for the list. */
  archivedFilter: ArchivedFilter
  /** Sessions being permanently deleted; search never shows them. */
  deletingSessionIds: readonly SessionNode['id'][]
  /** Unarchive an archived result row in place. */
  onUnarchive: (id: SessionNode['id']) => void
  query: string
  resultLimit: number
  searchRetryMs?: number | undefined
  searchRetryMaxMs?: number | undefined
  collapsed?: boolean | undefined
  home?: string | undefined
}) {
  const panelActive = usePanelInfo(info => info.activePanelId !== null)
  const list = useSessions(s => s)
  const statuses = useSessionStatus(s => s)
  const searchedArchive = archivedFilter === 'show' ? undefined : archivedSessionIds
  const scope = useMemo(
    () => ({ query, archivedFilter, searchedArchive, collapsed }),
    [query, archivedFilter, searchedArchive, collapsed],
  )
  const [page, setPage] = useState<{
    scope: typeof scope
    limit: number
    before?: readonly SessionSearchItem[] | undefined
  }>({ scope, limit: resultLimit })
  if (page.scope !== scope) setPage({ scope, limit: resultLimit })
  const { before } = page
  const [lanes, setLanes] = useState(INITIAL_SEARCH_LANES)
  useEffect(() => {
    if (collapsed) {
      setLanes(INITIAL_SEARCH_LANES)
      return
    }
    const controller = new AbortController()
    const expanded = before !== undefined
    if (!expanded) setLanes(INITIAL_SEARCH_LANES)
    const timer = window.setTimeout(() => {
      runSearchLanes(
        query,
        archivedFilter,
        controller.signal,
        searchSessions,
        searchHistory,
        patch => {
          setLanes(current => updateSearchLanes(current, patch))
        },
        undefined,
        {
          ...(before ? { before, seen: before.map(item => item.sessionId), expanded: true, continuation: true, skipHistory: true } : {}),
          retryMs: searchRetryMs,
          retryMaxMs: searchRetryMaxMs,
        },
      )
    }, expanded ? 0 : SEARCH_DEBOUNCE_MS)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [collapsed, query, archivedFilter, searchedArchive, before, searchSessions, searchHistory, searchRetryMs, searchRetryMaxMs])
  const [built, setBuilt] = useState(() => ({
    list, workspaces, archivedSessionIds, archivedFilter, deletingSessionIds,
    index: sessionSearchIndex(list, workspaces, archivedSessionIds, archivedFilter, deletingSessionIds),
  }))
  let index = built.index
  if (built.list !== list || built.workspaces !== workspaces
    || built.archivedSessionIds !== archivedSessionIds || built.archivedFilter !== archivedFilter
    || built.deletingSessionIds !== deletingSessionIds) {
    index = sessionSearchIndex(list, workspaces, archivedSessionIds, archivedFilter, deletingSessionIds, built.index)
    setBuilt({ list, workspaces, archivedSessionIds, archivedFilter, deletingSessionIds, index })
  }
  const merged = useMemo(() => mergeSearchPages(lanes), [lanes])
  const local = useMemo(() => matchSessionMetadata(index, query), [index, query])
  const results = useMemo(
    () => mixSearch(
      deriveSearchResults(local, statuses, merged, page.limit),
      conversations.rows, list, query, page.limit,
    ),
    [local, statuses, merged, page.limit, conversations, list, query],
  )
  const { pending, timedOut, failed, metadataOnly, noMatches } = searchFeedback(lanes, results.items.length)
  const now = Date.now()
  const currentId = conversations.current ? undefined : viewingNativeId ?? (panelActive ? undefined : currentRowSessionId(list))
  const showMore = useCallback(() => {
    const fetch = merged.hasMore && merged.items.length <= page.limit
    setPage({ scope, limit: page.limit + resultLimit, before: fetch ? lanes.body.items : before })
  }, [scope, page.limit, resultLimit, before, merged, lanes.body.items])
  const more = useRef<HTMLButtonElement>(null)
  const moreShown = !pending && results.hasMore
  const skeleton = (pending || results.hasMore) && (
    <span className={css.skeletonRow} aria-hidden="true">
      <span className={css.skeletonDot} />
      <span className={css.skeletonBars}>
        <span className={css.skeletonBar} />
        <span className={clsx(css.skeletonBar, css.skeletonBarWide)} />
      </span>
    </span>
  )
  useEffect(() => {
    if (!moreShown) return
    const area = more.current?.closest('[data-sidebar-list-area]')
    if (area == null) return
    const reachBottom = (): void => {
      if (area.ownerDocument.activeElement === more.current) return
      if (area.scrollTop > 0 && Math.ceil(area.scrollTop + area.clientHeight) >= area.scrollHeight) showMore()
    }
    area.addEventListener('scroll', reachBottom, { passive: true })
    return () => { area.removeEventListener('scroll', reachBottom) }
  }, [moreShown, showMore])

  return (
    <div className={clsx(css.treeBody, css.wide)}>
      <div className={css.list}>
        <div className={css.searchTree} role="tree" aria-label={t('search.results.aria')}>
          {results.items.map(result => {
            if ('item' in result) return <ConversationRowItem key={result.id} row={result} source={conversations.source}
              selected={result.id === conversations.current?.id} t={t} onSearchPick={onSearchPick} />
            const Row = result.archived ? ArchivedRow : SearchResultItem
            return <Row key={result.id} result={result} query={query} currentId={currentId} onOpen={open}
              onUnarchive={onUnarchive} useSessionAccess={useSessionAccess} now={now} renderSlot={renderSlot}
              home={home} t={t} />
          })}
        </div>
        {moreShown ? (
          <button ref={more} type="button" className={css.searchMore} aria-label={t('search.more')} onClick={showMore}>
            <span className={css.skeletonPulse}>{skeleton}</span>
          </button>
        ) : pending && (
          <div role="status" className={clsx(css.searchTail, css.skeletonPulse)} aria-label={t('search.pending')}>
            {skeleton}
            {results.items.length === 0 && skeleton}
          </div>
        )}
        {timedOut && <div className={css.searchStatus} role="status">{searchTimedOut()}</div>}
        {!pending && !timedOut && failed && (
          <div className={results.items.length === 0 ? css.empty : css.searchStatus} role="status">
            {t('search.metadataOnly')}
          </div>
        )}
        {metadataOnly && <div className={css.empty}>{t('search.metadataOnly')}</div>}
        {noMatches && <div className={css.empty}>{t('search.noMatches')}</div>}
      </div>
    </div>
  )
}

/**
 * Render the browsing region.
 * @param props - composed slot props (shell owner share + store + injected actions).
 * @returns the region element tree.
 */
export function WorkspaceBrowser({
  wide,
  collapsed,
  usePanelInfo,
  expandSidebar,
  useSectionScroller,
  useSessions,
  useSessionStatus,
  useSessionAccess,
  useWorkspaceAccess,
  useWorkspaces,
  useStore,
  actions,
  startSession,
  open,
  requestSessionRename,
  notifyArchivedNotOpenable,
  useWorkspaceActionRequest, settleWorkspaceAction,
  deleteWorkspace,
  insertWorkspaceBefore,
  unarchiveSession,
  searchSessions,
  searchHistory,
  searchResultLimit,
  useDirectoryFlow,
  useHostInfo,
  useSearchRetryMs,
  useSearchRetryMaxMs,
  useShortcuts,
  useWorkspaceShortcuts,
  requestSearch,
  requestAddWorkspace,
  closeAddWorkspace,
  renderSlot: renderOrdinary, renderSectionSlot: renderSection, renderFactorySlot, useContextMenuOpener, useContextMenu,
  t, section, searchTimedOut, ordinaryListScope, archive, catalog = emptyCatalog,
}: BrowserProps) {
  const snapshot = useSyncExternalStore(catalog.subscribe, catalog.getSnapshot)
  const viewer = useSyncExternalStore(archive.subscribe, archive.getSnapshot)
  const viewing = viewer?.viewing ?? noSelection
  const selection = useSyncExternalStore(viewing.subscribe, viewing.getSnapshot)
  const home = useHostInfo(info => info.home)
  const searchRetryMs = useSearchRetryMs(ms => ms)
  const searchRetryMaxMs = useSearchRetryMaxMs(ms => ms)
  const shortcuts = useShortcuts(rows => rows)
  const searchShortcut = shortcuts.find(row => row.id === 'session.search')
  const addShortcut = shortcuts.find(row => row.id === 'workspace.add')
  const shortcutState = useWorkspaceShortcuts(state => state)
  // Ordering remains live while the rail or search replaces the list body.
  const list = useSessions(state => state)
  const storedWorkspaces = useWorkspaces(state => state.items)
  // Depend on the resolved name: it is the only translation in these titles.
  const defaultWorkspaceName = t('workspace.defaultName')
  const workspaces = useMemo(
    () => storedWorkspaces.map(workspace => ({
      ...workspace,
      title: workspaceDisplayTitle(workspace.title, defaultWorkspaceName),
    })),
    [storedWorkspaces, defaultWorkspaceName],
  )
  const workspacePhase = useWorkspaces(state => state.phase)
  const workspaceStreamState = useWorkspaces(state => state.state)
  const archivedSessionIds = useWorkspaces(state => state.archivedSessionIds)
  const pinnedSessionIds = useWorkspaces(state => state.pinnedSessionIds)
  const deletingSessionIds = useWorkspaces(state => state.deletingSessionIds)
  // Live occupancy of this surface's directory-flow hole (the same source the
  // flow reads): a composition without a picking affordance can add nothing.
  const directoryFlowAvailable = useDirectoryFlow(occupied => occupied)
  const groupBy = useStore(s => s.groupBy)
  const orderBy = useStore(s => s.orderBy)
  // Persisted view blobs written before the archived filter existed rehydrate
  // without the field; they read as the default hide-archived view.
  const archivedFilter = useStore(s => s.archivedFilter ?? 'default')
  const groupExpansion = useStore(s => s.groupExpansion)
  const sessionOrderByAccount = useStore(s => s.sessionOrderByAccount)
  // Keep the normal main Session and all ordering inputs intact while reading an archive.
  const viewingArchiveId = visibleArchive(list, archivedSessionIds, selection, deletingSessionIds)
  const guardedOpen = useCallback((id: SessionId): boolean => {
    if (!archivedSessionIds.includes(id)) { open(id); return true }
    if (archive.open(id)) return true
    notifyArchivedNotOpenable()
    return false
  }, [archivedSessionIds, open, archive, notifyArchivedNotOpenable])
  const leaveArchivedOnly = (): void => { actions.setArchivedFilter('default') }
  const workspaceReady = workspacePhase === 'ready' && workspaceStreamState !== 'loading'
  const mainSessionId = currentRowSessionId(list)
  const currentBlank = mainSessionId !== undefined && list.byId[mainSessionId]?.blank === true
    ? mainSessionId
    : undefined
  const ungroupedMemberIds = useMemo(() => {
    const accounted = new Set(workspaces.flatMap(workspace => workspace.sessionIds))
    return list.ids.filter(id => list.byId[id] !== undefined && !accounted.has(id))
  }, [list, workspaces])
  const orderState = useMemo(
    () => ({ pinnedSessionIds, archivedSessionIds }),
    [archivedSessionIds, pinnedSessionIds],
  )
  const rowState = useMemo<SessionRowState>(
    () => ({ ...orderState, deletingSessionIds, archivedFilter }),
    [orderState, deletingSessionIds, archivedFilter],
  )
  const conversations = useMemo(() => projectConversations(catalog, snapshot, list, workspaces, rowState),
    [catalog, snapshot, list, workspaces, rowState])
  // Each update builds this set again. Rows keep their renderer until a member changes.
  const targetIds = [...conversations.targets].sort().join()
  const [renderSlot, renderSectionSlot] = useMemo(() => {
    function withDestination(render: BrowserProps['renderSlot']): BrowserProps['renderSlot'] {
      if (!conversations.targets.size) return render
      return (name, owner, options) => {
        const content = render(name, owner, options)
        return name === 'sidebar.session.row.trailing' && hasSession(owner) && conversations.targets.has(owner.sessionId)
          ? <><small data-acp-destination="">DSH</small>{content}</> : content
      }
    }
    return [withDestination(renderOrdinary), withDestination(renderSection)] as const
  }, [renderOrdinary, renderSection, targetIds])
  const viewingOriginalId = conversations.original && (archivedFilter === 'show'
    || archivedSessionIds.includes(conversations.original) === (archivedFilter === 'only')) ? conversations.original : undefined
  const viewingNativeId = viewingArchiveId ?? viewingOriginalId ?? null
  const viewingId = conversations.current?.id ?? viewingNativeId
  const display = useMemo(() => displayRows(list, rowState, viewingArchiveId), [list, rowState, viewingArchiveId])
  const flatMemberIds = useMemo(() => sessionMemberIds(list), [list])
  const orderedWorkspaces = useMemo(() => workspaces.map((workspace) => {
    const memberIds = workspace.sessionIds
    const baseOrder = orderBy === 'updated'
      ? orderByRecency(memberIds, list.byId)
      : reconcileManualOrder(memberIds, sessionOrderByAccount[workspace.workspaceId], list.byId, orderState)
    return {
      ...workspace,
      sessionIds: pinCurrentBlank(
        baseOrder,
        currentBlank !== undefined && memberIds.includes(currentBlank) ? currentBlank : undefined,
      ),
    }
  }), [currentBlank, list.byId, orderBy, orderState, sessionOrderByAccount, workspaces])
  const orderedUngroupedSessionIds = useMemo(() => {
    const baseOrder = orderBy === 'updated'
      ? orderByRecency(ungroupedMemberIds, list.byId)
      : reconcileManualOrder(ungroupedMemberIds, sessionOrderByAccount[UNGROUPED_KEY], list.byId, orderState)
    return pinCurrentBlank(
      baseOrder,
      currentBlank !== undefined && ungroupedMemberIds.includes(currentBlank) ? currentBlank : undefined,
    )
  }, [currentBlank, list.byId, orderBy, orderState, sessionOrderByAccount, ungroupedMemberIds])
  const orderedFlatSessionIds = useMemo(() => {
    const baseOrder = orderBy === 'updated'
      ? orderByRecency(flatMemberIds, list.byId)
      : reconcileManualOrder(flatMemberIds, sessionOrderByAccount[FLAT_SESSION_ORDER_KEY], list.byId, orderState)
    return pinCurrentBlank(
      baseOrder,
      currentBlank !== undefined && flatMemberIds.includes(currentBlank) ? currentBlank : undefined,
    )
  }, [currentBlank, flatMemberIds, list.byId, orderBy, orderState, sessionOrderByAccount])
  const activeSessionOrders = useMemo<Readonly<Record<string, readonly SessionId[]>>>(() => Object.fromEntries([
    ...orderedWorkspaces.map(workspace => [workspace.workspaceId, workspace.sessionIds] as const),
    [UNGROUPED_KEY, orderedUngroupedSessionIds] as const,
    [FLAT_SESSION_ORDER_KEY, orderedFlatSessionIds] as const,
  ]), [orderedFlatSessionIds, orderedUngroupedSessionIds, orderedWorkspaces])
  useEffect(() => {
    if (workspacePhase !== 'ready') return
    actions.retainAccountKeys([
      UNGROUPED_KEY,
      FLAT_SESSION_ORDER_KEY,
      ...workspaces.map(workspace => workspace.workspaceId),
    ])
  }, [actions.retainAccountKeys, workspacePhase, workspaces])
  useEffect(() => {
    if (list.phase !== 'ready' || workspaceReady || orderBy !== 'manual' || currentBlank === undefined) return
    // A first prompt can end blank pinning before the Workspace baseline arrives.
    // Preserve saved members until that baseline can establish departures.
    const changed: Record<string, readonly string[]> = {}
    for (const [key, ids] of Object.entries(activeSessionOrders)) {
      if (key !== FLAT_SESSION_ORDER_KEY && workspacePhase !== 'ready') continue
      const saved = sessionOrderByAccount[key] ?? []
      if (ids[0] !== currentBlank || saved[0] === currentBlank) continue
      changed[key] = [currentBlank, ...saved.filter(id => id !== currentBlank)]
    }
    if (Object.keys(changed).length > 0) actions.syncSessionOrders(changed)
  }, [
    actions.syncSessionOrders,
    activeSessionOrders,
    currentBlank,
    list.phase,
    orderBy,
    sessionOrderByAccount,
    workspacePhase,
    workspaceReady,
  ])
  useEffect(() => {
    if (list.phase !== 'ready' || !workspaceReady || orderBy !== 'manual' || currentBlank === undefined) return
    const moved = Object.entries(activeSessionOrders).some(([key, ids]) =>
      ids[0] === currentBlank && sessionOrderByAccount[key]?.[0] !== currentBlank)
    if (moved) actions.syncSessionOrders(activeSessionOrders)
  }, [
    actions.syncSessionOrders,
    activeSessionOrders,
    currentBlank,
    list.phase,
    orderBy,
    sessionOrderByAccount,
    workspaceReady,
  ])
  const saveSessionOrder = (accountKey: string, order: readonly string[]): void => {
    actions.setSessionOrder(accountKey, order, activeSessionOrders)
  }
  // The query outlives the tree and the input (both wide-only) so collapsing
  // does not silently drop an in-progress filter.
  const [query, setQuery] = useState('')
  const [searchExpanded, setSearchExpanded] = useState(false)
  const [searchSpacingMotionEnabled, setSearchSpacingMotionEnabled] = useState(false)
  const [searchOnExpand, setSearchOnExpand] = useState(false)
  const [lastSearchRequest, setLastSearchRequest] = useState(0)
  // Search state must commit before the effect expands the shell's external store.
  if (lastSearchRequest !== shortcutState.searchRequest) {
    setLastSearchRequest(shortcutState.searchRequest)
    if (shortcutState.searchRequest !== 0) {
      setSearchExpanded(true)
      setSearchSpacingMotionEnabled(wide)
      if (!wide) setSearchOnExpand(true)
    }
  }
  // Search gestures animate spacing; entering wide layout from the rail lands at its final geometry.
  if (!wide && searchSpacingMotionEnabled) setSearchSpacingMotionEnabled(false)
  const changeSearchExpanded = (expanded: boolean): void => {
    setSearchSpacingMotionEnabled(wide)
    setSearchExpanded(expanded)
  }
  const [revealSessionId, setRevealSessionId] = useState<SessionId | undefined>(undefined)
  const normalizedQuery = sanitizeSearchQuery(query).trim()
  const browserRef = useRef<HTMLDivElement | null>(null)
  const searchRoot = useRef<HTMLDivElement | null>(null)
  const wsPlusRef = useRef<HTMLButtonElement>(null)
  const panelActive = usePanelInfo(info => info.activePanelId !== null)
  const top = section.useSection({
    enabled: wide && archivedFilter !== 'only' && normalizedQuery === '',
    browserRef, searchRoot, wsPlusRef, list, rowState, workspaces, home, t,
    currentId: viewingNativeId ?? (panelActive || conversations.current ? undefined : mainSessionId),
    open: guardedOpen, requestSessionRename, renderSlot: renderSectionSlot, renderFactorySlot,
    useContextMenuOpener, useContextMenu, useSessionAccess, useSessions, useSessionStatus,
  })
  const { excluded, drag: watchDrag } = top
  useLayoutEffect(() => {
    ordinaryListScope.publish(wide ? { excludedIds: excluded, archiveFilter: archivedFilter, viewingArchiveId, groupBy,
      viewingOriginalId, localRows: conversations.scope } : undefined)
  }, [ordinaryListScope, wide, excluded, archivedFilter, viewingArchiveId, groupBy, viewingOriginalId, conversations])
  useLayoutEffect(() => () => ordinaryListScope.publish(undefined), [ordinaryListScope])
  const searchInput = useRef<HTMLInputElement | null>(null)
  // The list area is this section's own vertical scroller; the sidebar hands wheel
  // scrolling over its viewport to it once the navigation has moved away.
  const { bindScrollerRef } = useSectionScroller()
  const focusSearch = useCallback(() => {
    searchInput.current?.focus({ preventScroll: true })
  }, [])
  // Section-header ＋ opens the picker menu (same popover in wide and rail
  // states; the menu anchors on this button).
  const wsPickerOpen = shortcutState.addRequested
  const workspaceActionRequest = useWorkspaceActionRequest(value => value)

  // Wait for the ordinary-list scope and its filters to settle. An acknowledged reveal
  // stays cleared through status updates. The host row scrolls without moving focus.
  const panelTarget = wide && workspaceReady && normalizedQuery === '' ? viewingId : null
  const [pendingPanel, setPendingPanel] = useState<string | null>(null)
  useEffect(() => {
    setPendingPanel(null)
    if (!panelTarget) return
    const frame = requestAnimationFrame(() => setPendingPanel(panelTarget))
    return () => { cancelAnimationFrame(frame) }
  }, [panelTarget, groupBy])
  const reveal = viewingId === null ? revealSessionId
    : panelTarget && pendingPanel === panelTarget ? panelTarget : undefined

  const closeSearch = () => {
    setQuery('')
    changeSearchExpanded(false)
  }
  const openSearchResult = (sessionId: SessionId): void => {
    if (!guardedOpen(sessionId)) return
    setRevealSessionId(archivedSessionIds.includes(sessionId) || top.includes(sessionId) ? undefined : sessionId)
    closeSearch()
  }
  const acknowledgeSessionReveal = useCallback((sessionId: string): void => {
    setRevealSessionId(current => current === sessionId ? undefined : current)
    setPendingPanel(current => current === sessionId ? null : current)
  }, [])
  useEffect(() => {
    if (normalizedQuery !== '') setRevealSessionId(undefined)
  }, [normalizedQuery])

  // Rail search = expand + land in the search box: the flag arms before the
  // expand request; once the shell flips wide the input mounts and takes focus.
  useEffect(() => {
    if (wide && searchOnExpand) {
      const timer = window.setTimeout(() => {
        focusSearch()
        setSearchOnExpand(false)
      }, EXPAND_SLIDE_MS)
      return () => { window.clearTimeout(timer) }
    }
  }, [wide, searchOnExpand, focusSearch])
  useEffect(() => {
    if (shortcutState.searchRequest === 0) return
    closeAddWorkspace()
    if (!wide || searchInput.current?.closest('[inert]')) {
      setSearchOnExpand(true)
      expandSidebar()
    } else focusSearch()
  }, [shortcutState.searchRequest, focusSearch])

  useEffect(() => {
    if (!wide || !searchExpanded || searchOnExpand) return
    focusSearch()
  }, [wide, searchExpanded, searchOnExpand, focusSearch])

  // Outside-click dismissal stays off while the rail gesture is in flight
  // (searchOnExpand): the rail click flips the shell wide and mounts this
  // listener during its own dispatch, then keeps bubbling to document with
  // the now-unmounted rail button as its target — outside searchRoot, so the
  // listener would dismiss the search that click just opened.
  useEffect(() => {
    if (!wide || !searchExpanded || searchOnExpand) return
    const onClick = (event: MouseEvent): void => {
      if (!(event.target instanceof Node) || searchRoot.current?.contains(event.target) === true) return
      searchInput.current?.blur()
      if (normalizedQuery !== '') return
      changeSearchExpanded(false)
    }
    document.addEventListener('click', onClick)
    return () => { document.removeEventListener('click', onClick) }
  }, [normalizedQuery, wide, searchExpanded, searchOnExpand])

  // The search results' restore button; the row actions own the rest of the
  // Session verbs as slot entries.
  const onSessionUnarchive = (sessionId: SessionNode['id']) => {
    unarchiveSession(sessionId).catch((reason: unknown) => {
      console.warn('session unarchive rejected:', reason)
    })
  }
  // Both ordinary views use the same projected rows, open action and one-shot reveal.
  // Search continues to use the full catalog and the user's actual filter.
  const ordinaryProps = {
    list: display.list, rowState: display.rowState, viewingNativeId, conversations, excluded, watchDrag,
    saved: orderBy === 'manual' ? sessionOrderByAccount : undefined,
    // A takeover exchanges two representations of one row. Skip AnimatedRows' inert exit copy here.
    workspaceReady, animationResetKey: JSON.stringify([groupBy, orderBy, archivedFilter, targetIds]),
    useSessionAccess, useSessionStatus, usePanelInfo, useContextMenu, useContextMenuOpener,
    renderSlot, renderFactorySlot, home, t, open: guardedOpen, onLeaveArchivedOnly: leaveArchivedOnly,
    onSessionRenameRequest: requestSessionRename, setSessionOrder: saveSessionOrder,
    revealSessionId: reveal, onSessionRevealed: acknowledgeSessionReveal,
  }
  return (
    <div ref={browserRef} className={clsx(css.root, !wide && css.rail)}>
      {top.content}
      <div className={clsx(css.sectionHeader, wide && searchSpacingMotionEnabled && css.searchSpacingMotion)} data-sidebar-workspace-header="">
        {wide && (
          <span className={clsx(css.sectionLabel, css.wide, searchExpanded && css.sectionLabelHidden)}>
            {groupBy === 'flat' ? t('section.sessions') : t('section.workspaces')}
          </span>
        )}
        {wide && (
          <div className={clsx(css.searchSlot, searchExpanded && css.searchSlotExpanded)}>
            <div
              ref={searchRoot}
              className={clsx(css.search, searchExpanded && css.searchExpanded)}
              onClick={() => {
                closeAddWorkspace()
                changeSearchExpanded(true)
                focusSearch()
              }}
            >
              <Tooltip label={t('search')} shortcutKeys={searchShortcut?.keys} side="bottom" delayMs={500} disabled={searchExpanded} portal>
                <button
                  type="button"
                  className={css.searchButton}
                  aria-label={t('search.sessions.aria')}
                  aria-keyshortcuts={searchShortcut?.aria}
                  aria-expanded={searchExpanded}
                  onClick={() => {
                    requestSearch()
                  }}
                >
                  <IconSearchOutlineRegular size={searchExpanded ? 11 : 14} />
                </button>
              </Tooltip>
              <input
                ref={searchInput}
                className={css.searchInput}
                type="text"
                placeholder={t('search.placeholder')}
                maxLength={SEARCH_QUERY_MAX_CODE_UNITS}
                value={query}
                tabIndex={searchExpanded ? 0 : -1}
                onChange={(e) => { setQuery(sanitizeSearchQuery(e.target.value)) }}
                onKeyDown={(e) => {
                  if (e.key !== 'Escape') return
                  setQuery('')
                  changeSearchExpanded(false)
                }}
              />
              {searchExpanded && (
                <button
                  type="button"
                  className={css.clearButton}
                  aria-label={t('search.clear')}
                  onClick={(e) => {
                    e.stopPropagation()
                    setQuery('')
                    changeSearchExpanded(false)
                  }}
                >
                  <IconCloseFillRegular />
                </button>
              )}
            </div>
          </div>
        )}
        <div className={clsx(css.headerActions, wide && searchExpanded && css.headerActionsHidden)}>
          {wide && (
            <ViewOptionsMenu
              groupBy={groupBy}
              orderBy={orderBy}
              archivedFilter={archivedFilter}
              onGroupPick={actions.setGroupBy}
              onOrderPick={(mode) => { actions.setOrderBy(mode, activeSessionOrders) }}
              onArchivedFilterPick={actions.setArchivedFilter}
              t={t}
            />
          )}
          {/* Adding is the button's one action, so a composition with no
              picking affordance has nothing to offer here: the region hides the
              button rather than leaving a dead one in the header. */}
          {directoryFlowAvailable && (
            <Tooltip label={t('workspace.add')} shortcutKeys={addShortcut?.keys} side="bottom" delayMs={500} portal>
              <button
                ref={wsPlusRef}
                type="button"
                className={css.iconButton}
                aria-label={t('workspace.add')}
                aria-keyshortcuts={addShortcut?.aria}
                onClick={() => {
                  requestAddWorkspace()
                }}
              >
                <IconProjectAddOutlineRegular size={wide ? 16 : 18} />
              </button>
            </Tooltip>
          )}
        </div>
        {renderFactorySlot('workspace.picker', {
          open: wsPickerOpen,
          anchorRef: wsPlusRef,
          onPick: (workspaceId) => {
            closeAddWorkspace()
            startSession(workspaceId, { clearPreviousDraft: false })
          },
          onClose: closeAddWorkspace,
        })}
      </div>

      {/* The collapsed rail keeps search as its own 36px control. */}
      {!wide && <div className={css.search}>
        <Tooltip label={t('search')} shortcutKeys={searchShortcut?.keys} portal>
          <button
            type="button"
            className={css.searchButton}
            aria-label={t('search.sessions.aria')}
            aria-keyshortcuts={searchShortcut?.aria}
            onClick={() => {
              requestSearch()
            }}
          >
            <IconSearchOutlineRegular size={18} />
          </button>
        </Tooltip>
      </div>}

      {top.returnTarget}
      <div ref={wide ? bindScrollerRef : undefined} {...top.listProps}
        className={clsx(css.listArea, collapsed && css.collapsing, top.listProps?.className)}
        data-sidebar-list-area="">
        <ArchiveLabel.Provider value={workspacePhase === 'ready' ? viewer?.viewLabel() : undefined}>
          {wide && (normalizedQuery !== ''
            ? (
              <SearchResults
                key={`${archivedFilter}:${normalizedQuery}`}
                usePanelInfo={usePanelInfo}
                useSessionAccess={useSessionAccess}
                useSessions={useSessions}
                useSessionStatus={useSessionStatus}
                open={openSearchResult}
                onUnarchive={onSessionUnarchive}
                workspaces={workspaces}
                archivedSessionIds={archivedSessionIds}
                archivedFilter={archivedFilter}
                deletingSessionIds={deletingSessionIds}
                query={normalizedQuery}
                searchSessions={searchSessions}
                searchHistory={searchHistory}
                resultLimit={searchResultLimit}
                searchRetryMs={searchRetryMs}
                searchRetryMaxMs={searchRetryMaxMs}
                collapsed={collapsed}
                renderSlot={renderSlot}
                home={home}
                t={t}
                searchTimedOut={searchTimedOut}
                viewingNativeId={viewingNativeId}
                conversations={conversations}
                onSearchPick={closeSearch}
              />
            )
            : groupBy === 'flat'
              ? <FlatList {...ordinaryProps} sessionIds={orderedFlatSessionIds} />
              : (
                <SessionTree
                  {...ordinaryProps}
                  useWorkspaceAccess={useWorkspaceAccess}
                  shortcuts={shortcuts}
                  workspaces={orderedWorkspaces}
                  ungroupedSessionIds={orderedUngroupedSessionIds}
                  nestWorkspaces={groupBy === 'workspace-tree'}
                  groupExpansion={groupExpansion}
                  setGroupExpanded={actions.setGroupExpanded}
                  startSession={startSession}
                  insertWorkspaceBefore={insertWorkspaceBefore}
                />
              ))}
        </ArchiveLabel.Provider>
      </div>

      {workspaceActionRequest !== null && <WorkspaceDialogs key={`${workspaceActionRequest.action}/${workspaceActionRequest.workspaceId}`}
        request={workspaceActionRequest} workspaces={workspaces} deleteWorkspace={deleteWorkspace}
        settleWorkspaceAction={settleWorkspaceAction} t={t} />}
    </div>
  )
}
