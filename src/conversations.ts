import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { GroupNode, SearchResultSet, SessionNode, SessionRowState } from '@deepseek-ai/dsh-client-ui-workspace/src/client/tree.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import { isListedSession } from './catalog'
import type { ConversationCatalog, ConversationItem, ConversationSnapshot } from './contract'
import type { LocalRowScope } from './scope'

/** Only the rendering layer sees both kinds of rows. A local key cannot be a SessionId. */
export interface ConversationRow {
  id: `acp:${string}`
  item: ConversationItem
  group: string
  workspace: string
  updatedAt: number
}
export type BrowserRow = SessionNode | ConversationRow
export type BrowserGroup = GroupNode & { rows: readonly BrowserRow[] }

export const emptyCatalog = {
  getSnapshot: (): ConversationSnapshot => emptySnapshot,
  subscribe: () => () => {},
  open: () => false,
  Menu: () => null,
} satisfies ConversationCatalog
const emptySnapshot: ConversationSnapshot = { items: [] }

function pathKey(path: string) {
  if (/^[a-z]:[/\\]|^\\\\/i.test(path)) return path.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()
  return path.replace(/\/+$/, '') || '/'
}

/** Match a saved identity first. Only legacy records may use a unique directory match. */
function workspaceLookup(workspaces: readonly WorkspaceView[]) {
  const byId = new Map<string, WorkspaceView>()
  const byPath = new Map<string, WorkspaceView | undefined>()
  for (const workspace of workspaces) {
    byId.set(workspace.workspaceId, workspace)
    const key = pathKey(workspace.path)
    byPath.set(key, byPath.has(key) ? undefined : workspace)
  }
  return (item: ConversationItem) => item.workspaceId === undefined
    ? item.cwd ? byPath.get(pathKey(item.cwd)) : undefined
    : byId.get(item.workspaceId)
}

function newestFirst(left: { updatedAt: number; id: string }, right: { updatedAt: number; id: string }) {
  return right.updatedAt - left.updatedAt || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
}

/** Resolve a completed binding against the full catalog before any filtering, paging or section exclusions. */
export function projectConversations(
  source: ConversationCatalog, snapshot: ConversationSnapshot, list: SessionListState,
  workspaces: readonly WorkspaceView[], rowState: SessionRowState,
) {
  const rows: ConversationRow[] = []
  const targets = new Set<SessionId>()
  const byGroup = new Map<string, ConversationRow[]>()
  const scope: LocalRowScope[] = []
  let current: ConversationRow | undefined
  let original: SessionId | undefined
  if (snapshot.items.length) {
    const idOf = new Map<string, SessionId>(list.ids.map(id => [id, id]))
    const deleting = new Set<string>(rowState.deletingSessionIds)
    const workspaceOf = workspaceLookup(workspaces)
    const seen = new Set<string>()
    const keys = new Set<string>([
      ...idOf.keys(),
      ...rowState.archivedSessionIds,
      ...rowState.pinnedSessionIds,
      ...rowState.deletingSessionIds,
    ])
    for (const item of snapshot.items) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
      const selected = item.id === snapshot.currentId
      if (item.targetId) {
        if (deleting.has(item.targetId)) continue
        const target = idOf.get(item.targetId)
        if (target) {
          const summary = list.byId[target]
          if (summary?.id === target && isListedSession(summary)) {
            targets.add(target)
            if (selected) original = target
          }
          continue
        }
        // A retained or hidden target must not reappear as a second, unrestricted local row.
        if (list.phase !== 'ready' || Object.hasOwn(list.byId, item.targetId) || keys.has(item.targetId)) continue
      }
      if (rowState.archivedFilter === 'only') continue
      const workspace = workspaceOf(item)
      let id: ConversationRow['id'] = `acp:${item.id}`
      while (keys.has(id)) id = `acp:${id}`
      keys.add(id)
      const group = workspace?.workspaceId ?? ''
      const row = { id, item, group, workspace: workspace?.title ?? '', updatedAt: item.updatedAt }
      rows.push(row)
      if (selected) current = row
      scope.push({ id, group, selected, activity: item.state === 'running' || item.state === 'approval' || !!item.draft })
    }
    rows.sort(newestFirst)
    for (const row of rows) {
      const members = byGroup.get(row.group)
      if (members) members.push(row)
      else byGroup.set(row.group, [row])
    }
  }
  return { source, rows, byGroup, current, targets, original, scope }
}
export type Conversations = ReturnType<typeof projectConversations>

/** Keep native blank, pin and saved manual positions ahead of new members, then merge by activity. */
export function mixRows(
  native: readonly SessionNode[], local: readonly ConversationRow[] | undefined, saved?: readonly string[],
): readonly BrowserRow[] {
  if (!local?.length) return native
  const fixed = new Set(saved)
  const rows: BrowserRow[] = []
  let index = 0
  for (const row of native) {
    if (!row.blank && !row.pinned && !fixed.has(row.id)) {
      while (index < local.length && ((saved && row.archived) || newestFirst(local[index]!, row) < 0)) rows.push(local[index++]!)
    }
    rows.push(row)
  }
  return rows.concat(local.slice(index))
}

export function mixGroups(
  groups: readonly GroupNode[], conversations: Conversations, expanded: readonly string[],
  saved?: Readonly<Record<string, readonly string[]>>,
): BrowserGroup[] {
  const all = [...groups]
  if (conversations.byGroup.has('') && !groups.some(group => group.key === '')) {
    all.push({ key: '', workspaceId: undefined, label: '', createdAt: undefined, cwd: undefined,
      sessionCount: 0, expanded: expanded.includes(''), containsCurrent: false, sessions: [] })
  }
  return all.map(group => ({
    ...group,
    sessionCount: group.sessionCount + (conversations.byGroup.get(group.key)?.length ?? 0),
    rows: group.expanded ? mixRows(group.sessions, conversations.byGroup.get(group.key), saved?.[group.key]) : [],
  }))
}

/** Only the first limit native hits can survive adding candidates. Rank those and local rows together
 * with the host matcher, preserving content-only results and their snippets in arrival order. */
export function mixSearch(
  native: SearchResultSet, local: readonly ConversationRow[], list: SessionListState, query: string, limit: number,
) {
  if (!local.length) return native
  const candidates = [
    ...native.items.map(row => ({ row, id: row.id, updatedAt: list.byId[row.id]?.updatedAt ?? 0 })),
    ...local.map(row => ({ row, id: row.id, updatedAt: row.updatedAt })),
  ].sort(newestFirst)
  const index = new TextSearchIndex(candidates, ({ row }) => 'item' in row
    ? { fuzzy: [row.item.title, row.workspace, row.item.label], substring: [row.item.id] }
    : { fuzzy: [row.title, row.workspace], substring: [row.id] })
  const localHits = index.search(query).map(hit => hit.row)
  const included = new Set(localHits.map(row => row.id))
  const items = [...localHits, ...native.items.filter(row => !included.has(row.id))]
  return { items: items.slice(0, limit), hasMore: native.hasMore || items.length > limit }
}
