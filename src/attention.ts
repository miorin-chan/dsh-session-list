import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

export type WaitingKind = 'approval' | 'plan-review' | 'question'
type Catalog = Pick<SessionListState, 'byId'> & Partial<Pick<SessionListState, 'projectionsBySession'>>
type Statuses = ReadonlyMap<SessionId, {
  readonly pendingInteraction?: { readonly kind: string }
  readonly running?: boolean
  readonly completionUnread?: boolean
}>

/** Live status, including an explicit false, wins over the last catalogue update. */
export function sessionActivity(id: SessionId, list: Catalog, statuses: Statuses, rowRunning = list.byId[id]?.running) {
  const status = statuses.get(id)
  const ownRunning = (status?.running ?? rowRunning) === true
  const pending = status?.pendingInteraction?.kind
  const waiting: WaitingKind | undefined = pending === 'approval' || pending === 'plan-review' || pending === 'question'
    ? pending : undefined
  const children = list.projectionsBySession?.[id]?.values?.subagentCatalog
  let runningSubagentCount = 0
  if (Array.isArray(children)) {
    for (const child of children) {
      if ((statuses.get(child.id)?.running ?? list.byId[child.id]?.running) === true) runningSubagentCount++
    }
  }
  return {
    waiting, runningSubagentCount, unread: status?.completionUnread === true,
    ownRunning, running: runningSubagentCount > 0 || ownRunning,
  }
}

export interface AttentionContext {
  list: Catalog
  statuses: Statuses
  pinned: ReadonlySet<SessionId>
  current?: SessionId | undefined
  drafts?: ReadonlySet<string>
}

/** Selection alone keeps the row visible but must never increment an activity count. */
export function attentionReason(id: SessionId, context: AttentionContext, archived = false) {
  const { list, statuses, pinned, current, drafts } = context
  if (list.byId[id] === undefined) return
  if (!archived) {
    const { waiting, running, unread } = sessionActivity(id, list, statuses)
    if (waiting || running || unread || drafts?.has(id)) return 'activity'
    if (pinned.has(id)) return 'pinned'
  }
  if (current === id) return 'current'
}

export function needsAttention(id: SessionId, context: AttentionContext): boolean {
  return attentionReason(id, context) !== undefined
}
