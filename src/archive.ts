import type { Context } from '@deepseek-ai/cordis'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionRowState } from '@deepseek-ai/dsh-client-ui-workspace/src/client/tree.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { ARCHIVE_VIEWER_SERVICE, getArchiveOpener, openArchive, type ArchiveViewer } from './archive-service'
import { isListedSession } from './catalog'

export const noSelection = { getSnapshot: () => null, subscribe: () => () => {} }

function viewerOf(ctx: Context): ArchiveViewer | undefined {
  const viewer: Partial<ArchiveViewer> | undefined = getArchiveOpener(ctx)
  if (typeof viewer?.viewLabel === 'function'
    && typeof viewer.viewing?.getSnapshot === 'function' && typeof viewer.viewing.subscribe === 'function') {
    return viewer as ArchiveViewer
  }
}

/** The panel owner has a direct reference. Other providers follow the Cordis service lifetime. */
export function archiveSource(ctx: Context, own?: ArchiveViewer) {
  let selected = own
  let disposed = false
  const listeners = new Set<() => void>()
  const update = (next: ArchiveViewer | undefined) => {
    if (disposed) return
    selected = next
    for (const listener of listeners) listener()
  }
  const fiber = own ? undefined : ctx.inject([ARCHIVE_VIEWER_SERVICE], scope => {
    const viewer = viewerOf(scope)
    if (viewer) scope.effect(() => {
      update(viewer)
      return () => { if (selected === viewer) update(undefined) }
    })
  })
  return {
    getSnapshot: () => selected,
    subscribe(listener: () => void) {
      if (!disposed) listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    open(id: SessionId): boolean {
      if (disposed) return false
      try {
        // A click can race service withdrawal between render and dispatch.
        return openArchive(own ?? viewerOf(ctx), id) === true
      } catch {
        return false
      }
    },
    dispose() {
      disposed = true
      fiber?.dispose()
      listeners.clear()
      selected = undefined
    },
  }
}

/** Validate again against the list being painted while the two catalog streams catch up. */
export function visibleArchive(
  list: SessionListState,
  archived: readonly SessionId[],
  id: SessionId | null,
  deleting: readonly SessionId[] = [],
) {
  if (!id || !archived.includes(id) || deleting.includes(id)) return null
  const row = list.byId[id]
  return row?.id === id && isListedSession(row) && list.ids.includes(id)
    ? id : null
}

/** Only derivation sees this copy. Keep real archive flags for pinning, badges, drag guards and row actions. */
export function displayRows(list: SessionListState, rowState: SessionRowState, viewing: SessionId | null) {
  if (!viewing || rowState.archivedFilter !== 'default') return { list, rowState }
  const byId = { ...list.byId }
  for (const id of rowState.archivedSessionIds) {
    if (id !== viewing) delete byId[id]
  }
  return {
    list: { ...list, byId, ids: list.ids.filter(id => byId[id] !== undefined) },
    rowState: { ...rowState, archivedFilter: 'show' as const },
  }
}
