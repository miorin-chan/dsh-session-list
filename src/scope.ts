// Bring the browser slot key into the renderer's declaration map for clients outside the sidebar.
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

// @deepseek-ai/dsh-client-ui-workspace 0.3.0-rc.4, src/client/stores.ts, createWorkspaceViewStore.
export const WORKSPACE_VIEW_KEY = 'dsh.workspace.view.v5'
export const ARCHIVE_FILTER_SERVICE = 'miorinWorkspaceArchiveFilter'
export type ArchiveFilter = 'default' | 'show' | 'only'
export type GroupBy = 'flat' | 'workspace' | 'workspace-tree'

export function asArchiveFilter(value: unknown): ArchiveFilter {
  return value === 'show' || value === 'only' ? value : 'default'
}

export function isGroupBy(value: unknown): value is GroupBy {
  return value === 'flat' || value === 'workspace' || value === 'workspace-tree'
}

/** Presentation only. These local keys must never be used as Session resources. */
export interface LocalRowScope {
  readonly id: `acp:${string}`
  readonly group: string
  readonly activity: boolean
  readonly selected: boolean
}

export interface OrdinaryListScope {
  readonly excludedIds: ReadonlySet<SessionId>
  readonly archiveFilter: ArchiveFilter
  readonly viewingArchiveId: SessionId | null
  readonly groupBy?: GroupBy
  readonly localRows?: readonly LocalRowScope[]
  readonly viewingOriginalId?: SessionId
}

export interface OrdinaryListSource {
  getSnapshot(): OrdinaryListScope | undefined
  subscribe(listener: () => void): () => void
}

const SLOT = 'sidebar.workspaces'
type StoredEntry = { inject?: () => unknown }
interface Slots {
  entriesOfSlot(name: typeof SLOT): readonly StoredEntry[]
  subscribe(name: typeof SLOT, listener: () => void): () => void
}

function readSource(entry: StoredEntry | undefined): OrdinaryListSource | undefined {
  try {
    const injected = entry?.inject?.() as { ordinaryListScope?: Partial<OrdinaryListSource> } | undefined
    const source = injected?.ordinaryListScope
    if (typeof source?.getSnapshot === 'function' && typeof source.subscribe === 'function') {
      return source as OrdinaryListSource
    }
  } catch {
    // Other workspace browsers need not expose this optional snapshot.
  }
}

function readScope(value: unknown): OrdinaryListScope | undefined {
  if (typeof value !== 'object' || value === null) return
  const { excludedIds, archiveFilter, viewingArchiveId, groupBy, localRows, viewingOriginalId } = value as Partial<OrdinaryListScope>
  if (archiveFilter !== 'default' && archiveFilter !== 'show' && archiveFilter !== 'only') return
  if (!(excludedIds instanceof Set) || ![...excludedIds].every(id => typeof id === 'string')) return
  // Older browsers only publish the filter and exclusions. Keep both even if the optional target is malformed.
  return {
    excludedIds, archiveFilter,
    viewingArchiveId: typeof viewingArchiveId === 'string' && viewingArchiveId.trim() ? viewingArchiveId : null,
    ...(isGroupBy(groupBy) ? { groupBy } : {}),
    ...(typeof viewingOriginalId === 'string' && viewingOriginalId ? { viewingOriginalId } : {}),
    ...(Array.isArray(localRows) && localRows.every(item => typeof item?.id === 'string' && item.id.startsWith('acp:')
      && typeof item.group === 'string' && typeof item.activity === 'boolean' && typeof item.selected === 'boolean')
      ? { localRows } : {}),
  }
}

/** Only the winning browser can tell which sessions its ordinary rows exclude. */
export function createOrdinaryListSource(slots: Slots): OrdinaryListSource {
  let entry: StoredEntry | undefined
  let source: OrdinaryListSource | undefined
  let checked: unknown
  let snapshot: OrdinaryListScope | undefined
  const resolve = () => {
    const winner = slots.entriesOfSlot?.(SLOT)[0]
    if (winner !== entry) {
      entry = winner
      source = readSource(winner)
    }
    return source
  }
  return {
    getSnapshot() {
      try {
        const value = resolve()?.getSnapshot()
        if (value !== checked) {
          snapshot = readScope(value)
          checked = value
        }
        return snapshot
      } catch {
        // A detached or incompatible provider cannot publish a valid list.
        return undefined
      }
    },
    subscribe(listener: () => void) {
      if (typeof slots.entriesOfSlot !== 'function' || typeof slots.subscribe !== 'function') return () => {}
      function watch(candidate: OrdinaryListSource | undefined) {
        if (!candidate) return
        try {
          const stop = candidate.subscribe(listener)
          if (typeof stop === 'function') return stop
        } catch { /* Keep listening for the next browser. */ }
        // A one-off read cannot replace a live subscription. Allow consumers to resume their fallback.
        if (source === candidate) source = undefined
      }
      let current = resolve()
      let stopSource = watch(current)
      const stopSlots = slots.subscribe(SLOT, () => {
        const next = resolve()
        if (next === current) return
        stopSource?.()
        current = next
        stopSource = watch(next)
        listener()
      })
      return () => { stopSlots(); stopSource?.() }
    },
  }
}
