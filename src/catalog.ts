import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionListState, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'

// Match @deepseek-ai/dsh-client-ui-workspace 0.3.0-rc.4, src/client/tree.ts, sessionVisible.
type Row = { origin?: unknown; blank?: boolean }

/** Child and side sessions belong to a parent row. A new draft can still own its own row. */
export function hasSessionRow(session: Row | undefined): boolean {
  return typeof session === 'object' && session !== null && session.origin !== 'subagent' && session.origin !== 'side'
}

/** Entries eligible for navigation independent of the currently selected draft. */
export function isListedSession(session: Row | undefined): boolean {
  return hasSessionRow(session) && !session?.blank
}

/** Navigation history and the rail track the actual conversation, including children. */
export function mainSessionId(
  byId: Readonly<Record<string, Pick<SessionSummary, 'id' | 'retainedBy'> | undefined>> | undefined,
): SessionId | undefined {
  if (!byId) return
  for (const session of Object.values(byId)) {
    // mainView is contributed by ui-session. Other plugin builds may not load that declaration.
    const retained = session?.retainedBy
    if (retained && 'mainView' in retained && typeof retained.mainView === 'number' && retained.mainView > 0) {
      return session.id
    }
  }
}

/** Resolve the displayed parent even if the main view is inside a child conversation. */
export function mainRowId(list: Pick<SessionListState, 'byId'>): SessionId | undefined {
  const main = mainSessionId(list.byId)
  if (main === undefined) return
  let row = list.byId[main]
  const seen = new Set<SessionId>()
  while (row) {
    if (hasSessionRow(row)) return row.id
    if (row.parentId === undefined || seen.has(row.id)) return
    seen.add(row.id)
    row = list.byId[row.parentId]
  }
}
