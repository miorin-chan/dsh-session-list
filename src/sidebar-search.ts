import type { ArchiveFilter } from './scope'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

export const TITLE_SEARCH_SERVICE = 'sessionTitleHistorySearch'
export interface SearchPage {
  items: readonly { sessionId: SessionId; snippet: string }[]
  hasMore: boolean
}
export type HistorySearchOutcome =
  | ({ status: 'ready' } & SearchPage)
  | { status: 'timeout' | 'unavailable' }

type BodySearch = (query: string, signal: AbortSignal) => Promise<SearchPage>

const SEARCH_ARCHIVE_MODES = {
  default: 'unarchived', show: 'all', only: 'archived',
} as const satisfies Record<ArchiveFilter, string>

export type SearchArchive = (typeof SEARCH_ARCHIVE_MODES)[ArchiveFilter]

export function isSearchArchive(value: unknown): value is SearchArchive {
  return Object.values(SEARCH_ARCHIVE_MODES).some(mode => mode === value)
}

/** Optional Client service. The provider supplies already-localized snippets. */
export interface SessionTitleHistorySearch {
  searchHistory(query: string, signal: AbortSignal, archive?: SearchArchive): Promise<HistorySearchOutcome>
}

function isTitleHistorySearch(value: unknown): value is SessionTitleHistorySearch {
  return typeof value === 'object' && value !== null
    && 'searchHistory' in value && typeof value.searchHistory === 'function'
}

/** A bad provider must not suppress native body hits or throw while the browser is painting. */
function checkedHistory(result: HistorySearchOutcome): HistorySearchOutcome {
  if (result?.status === 'timeout' || result?.status === 'unavailable') return result
  if (result?.status === 'ready' && typeof result.hasMore === 'boolean' && Array.isArray(result.items)
    && result.items.every(hit => typeof hit?.sessionId === 'string' && hit.sessionId && typeof hit.snippet === 'string')) {
    return result
  }
  return { status: 'unavailable' }
}

export type HistorySearch = (
  query: string, signal: AbortSignal, archive: SearchArchive,
) => Promise<HistorySearchOutcome> | undefined

export function createHistorySearch(ctx: { get(name: typeof TITLE_SEARCH_SERVICE): unknown }): HistorySearch {
  return (query, signal, archive) => {
    signal.throwIfAborted()
    const service = ctx.get(TITLE_SEARCH_SERVICE)
    if (isTitleHistorySearch(service)) return service.searchHistory(query, signal, archive)
  }
}

type BodyOutcome = ({ status: 'ready' } & SearchPage) | { status: 'timeout' | 'error' }
interface LaneOutcomes {
  body: BodyOutcome | { status: 'pending' }
  history: HistorySearchOutcome | { status: 'pending' }
}
type SearchLane = keyof LaneOutcomes
export interface SearchLanes extends LaneOutcomes {
  firstReady?: SearchLane
}

export const INITIAL_SEARCH_LANES: SearchLanes = { body: { status: 'pending' }, history: { status: 'unavailable' } }
const BODY_TIMEOUT_MS = 5_000

export function updateSearchLanes(current: SearchLanes, patch: Partial<LaneOutcomes>): SearchLanes {
  const firstReady = current.firstReady ?? (patch.body?.status === 'ready' ? 'body'
    : patch.history?.status === 'ready' ? 'history' : undefined)
  return { ...current, ...patch, firstReady }
}

/** Publish each lane independently. The body deadline never cancels the history request. */
export function runSearchLanes(
  query: string,
  archivedFilter: ArchiveFilter,
  signal: AbortSignal,
  searchBody: BodySearch,
  searchHistory: HistorySearch,
  update: (patch: Partial<LaneOutcomes>) => void,
  bodyTimeoutMs = BODY_TIMEOUT_MS,
): void {
  if (signal.aborted) return

  const body = new AbortController()
  const cancelBody = () => {
    clearTimeout(timer)
    body.abort(signal.reason)
  }
  const finishBody = (outcome: BodyOutcome) => {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancelBody)
    if (!body.signal.aborted) update({ body: outcome })
  }
  const timer = setTimeout(() => {
    finishBody({ status: 'timeout' })
    body.abort(new DOMException('Body search timed out', 'TimeoutError'))
  }, bodyTimeoutMs)
  signal.addEventListener('abort', cancelBody, { once: true })

  try {
    void searchBody(query, body.signal).then(
      page => finishBody({ ...page, status: 'ready' }),
      () => finishBody({ status: 'error' }),
    )
  } catch {
    finishBody({ status: 'error' })
  }
  if (signal.aborted) return

  const finishHistory = (outcome: HistorySearchOutcome) => {
    if (!signal.aborted) update({ history: checkedHistory(outcome) })
  }
  // Resolve the optional service per search so enabling/disabling its plugin does not remount the sidebar.
  try {
    const history = searchHistory(query, signal, SEARCH_ARCHIVE_MODES[archivedFilter])
    if (history === undefined) return
    if (!signal.aborted) update({ history: { status: 'pending' } })
    void history.then(finishHistory, () => finishHistory({ status: 'unavailable' }))
  } catch {
    finishHistory({ status: 'unavailable' })
  }
}

export function mergeSearchPages({ body, history, firstReady }: SearchLanes): SearchPage {
  const bodyPage = body.status === 'ready' ? body : undefined
  const historyPage = history.status === 'ready' ? history : undefined
  if (!bodyPage && !historyPage) return { items: [], hasMore: false }

  // A late lane can enrich an existing hit without moving it across the native row limit.
  const hits = new Map<SessionId, Partial<Record<SearchLane, string>>>()
  const add = (lane: SearchLane, page: SearchPage | undefined) => {
    if (!page) return
    for (const { sessionId, snippet } of page.items) {
      const previous = hits.get(sessionId)
      if (previous?.[lane] === undefined) hits.set(sessionId, { ...previous, [lane]: snippet })
    }
  }
  if (firstReady === 'history') {
    add('history', historyPage)
    add('body', bodyPage)
  } else {
    add('body', bodyPage)
    add('history', historyPage)
  }
  return {
    items: [...hits].map(([sessionId, match]) => ({
      sessionId, snippet: [match.history, match.body].filter(Boolean).join(' · '),
    })),
    hasMore: !!(bodyPage?.hasMore || historyPage?.hasMore),
  }
}

export function searchFeedback({ body, history }: SearchLanes, rowCount: number) {
  const pending = body.status === 'pending' || history.status === 'pending'
  const timedOut = body.status === 'timeout' || history.status === 'timeout'
  return { pending, timedOut, noMatches: !pending && !timedOut && rowCount === 0 }
}
