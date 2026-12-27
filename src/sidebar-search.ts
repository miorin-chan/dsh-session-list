import type {
  SessionSearchArchived, SessionSearchFrame, SessionSearchItem, SessionSearchStreamRequest,
} from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ArchiveFilter } from './scope'

export const TITLE_SEARCH_SERVICE = 'sessionTitleHistorySearch'
export interface HistorySearchPage {
  items: readonly { sessionId: SessionId; snippet: string }[]
  hasMore: boolean
}
export interface SearchPage {
  items: readonly SessionSearchItem[]
  hasMore: boolean
}
export type HistorySearchOutcome =
  | ({ status: 'ready' } & HistorySearchPage)
  | { status: 'timeout' | 'unavailable' }

export type BodySearch = (
  request: SessionSearchStreamRequest,
  signal: AbortSignal,
) => AsyncIterable<SessionSearchFrame>

export type BodyProgress = Extract<SessionSearchFrame, { type: 'done' }>['progress']

export const ARCHIVED_SEARCH: Record<ArchiveFilter, SessionSearchArchived> = {
  default: 'exclude', show: 'include', only: 'only',
}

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

export type BodyOutcome =
  | { status: 'pending'; items: readonly SessionSearchItem[]; hasMore: false; complete: boolean; progress?: BodyProgress }
  | { status: 'ready' | 'unavailable'; items: readonly SessionSearchItem[]; hasMore: boolean; complete: boolean; progress?: BodyProgress }
  | { status: 'timeout' | 'error'; items: readonly SessionSearchItem[]; hasMore: false }

interface LaneOutcomes {
  body: BodyOutcome
  history: HistorySearchOutcome | { status: 'pending' }
}
type SearchLane = keyof LaneOutcomes
export interface SearchLanes extends LaneOutcomes {
  firstReady?: SearchLane
}

export interface RunSearchOptions {
  readonly seen?: readonly SessionId[]
  readonly expanded?: boolean
  readonly continuation?: boolean
  readonly before?: readonly SessionSearchItem[]
  readonly skipHistory?: boolean
  readonly retryMs?: number
  readonly retryMaxMs?: number
}

export const INITIAL_SEARCH_LANES: SearchLanes = {
  body: { status: 'pending', items: [], hasMore: false, complete: true },
  history: { status: 'unavailable' },
}
const BODY_TIMEOUT_MS = 5_000

export function updateSearchLanes(current: SearchLanes, patch: Partial<LaneOutcomes>): SearchLanes {
  const firstReady = current.firstReady ?? (
    patch.body?.status === 'ready' || (patch.body?.items.length ?? 0) > 0 ? 'body'
      : patch.history?.status === 'ready' ? 'history' : undefined
  )
  return { ...current, ...patch, firstReady }
}

/** Publish each lane independently. The body inactivity deadline never cancels the history request. */
export function runSearchLanes(
  query: string,
  archivedFilter: ArchiveFilter,
  signal: AbortSignal,
  searchBody: BodySearch,
  searchHistory: HistorySearch,
  update: (patch: Partial<LaneOutcomes>) => void,
  bodyTimeoutMs = BODY_TIMEOUT_MS,
  options: RunSearchOptions = {},
): void {
  if (signal.aborted) return

  const { seen, expanded = false, continuation = false, before, skipHistory = false, retryMs, retryMaxMs } = options
  const body = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let settled = false
  let windowItems: readonly SessionSearchItem[] = []
  let fresh = new Map<SessionId, SessionSearchItem>()

  const clearTimers = () => {
    if (timer !== undefined) { clearTimeout(timer); timer = undefined }
    if (retryTimer !== undefined) { clearTimeout(retryTimer); retryTimer = undefined }
  }
  const currentItems = (): readonly SessionSearchItem[] => {
    if (windowItems.length > 0) return [...(before ?? []), ...windowItems]
    return [...(before ?? []), ...fresh.values()]
  }
  const cancelBody = () => {
    settled = true
    clearTimers()
    body.abort(signal.reason)
  }
  const stopListening = () => {
    clearTimers()
    signal.removeEventListener('abort', cancelBody)
  }
  const finishTerminal = (outcome: BodyOutcome) => {
    if (settled || body.signal.aborted) return
    settled = true
    stopListening()
    update({ body: outcome })
  }
  const armInactivity = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => {
      const items = currentItems()
      finishTerminal({ status: 'timeout', items, hasMore: false })
      body.abort(new DOMException('Body search timed out', 'TimeoutError'))
    }, bodyTimeoutMs)
  }

  signal.addEventListener('abort', cancelBody, { once: true })

  const retry = retryMs === undefined || retryMaxMs === undefined
    ? undefined
    : { delay: Math.min(retryMs, retryMaxMs), max: retryMaxMs }

  const runPass = async (refresh: boolean): Promise<void> => {
    fresh = new Map<SessionId, SessionSearchItem>()
    const request: SessionSearchStreamRequest = {
      query,
      archived: ARCHIVED_SEARCH[archivedFilter],
      ...(seen ? { expanded: true, seen } : {}),
      ...(refresh || continuation || expanded ? { continuation: true } : {}),
    }
    armInactivity()
    try {
      const frames = searchBody(request, body.signal)
      let done = false
      for await (const frame of frames) {
        if (settled || body.signal.aborted) return
        armInactivity()
        if (frame.type === 'matches') {
          for (const item of frame.items) {
            if (!fresh.has(item.sessionId)) fresh.set(item.sessionId, item)
          }
          if (!refresh && !expanded) {
            update({
              body: {
                status: 'pending',
                items: [...(before ?? []), ...fresh.values()],
                hasMore: false,
                complete: true,
              },
            })
          }
        } else {
          done = true
          if (timer !== undefined) { clearTimeout(timer); timer = undefined }
          const retained: SessionSearchItem[] = []
          for (const item of windowItems) {
            const updated = fresh.get(item.sessionId)
            if (updated) {
              retained.push(updated)
              fresh.delete(item.sessionId)
            }
          }
          windowItems = [...retained, ...fresh.values()]
          const items = [...(before ?? []), ...windowItems]
          const hasMore = frame.hasMore && windowItems.length > 0
          const indexing = frame.available && !frame.complete && (frame.progress?.state ?? 'indexing') === 'indexing'
          const outcome: BodyOutcome = {
            status: frame.available ? 'ready' : 'unavailable',
            items,
            hasMore,
            complete: frame.complete,
            ...(frame.progress === undefined ? {} : { progress: frame.progress }),
          }
          if (!indexing || retry === undefined) {
            finishTerminal(outcome)
            return
          }
          update({ body: outcome })
          const delay = retry.delay
          retry.delay = Math.min(retry.delay * 2, retry.max)
          retryTimer = setTimeout(() => {
            retryTimer = undefined
            if (!settled && !body.signal.aborted) void runPass(true)
          }, delay)
          return
        }
      }
      if (!done && !settled && !body.signal.aborted) {
        finishTerminal({
          status: 'ready',
          items: currentItems(),
          hasMore: false,
          complete: true,
        })
      }
    } catch {
      finishTerminal({ status: 'error', items: currentItems(), hasMore: false })
    }
  }

  void runPass(false)
  if (signal.aborted || skipHistory) return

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
  const bodyItems = body.status === 'ready' || body.items.length > 0 ? body.items : undefined
  const historyPage = history.status === 'ready' ? history : undefined
  if (!bodyItems && !historyPage) return { items: [], hasMore: false }

  // A late lane can enrich an existing hit without moving it across the native row limit.
  const hits = new Map<SessionId, { body?: SessionSearchItem; history?: string }>()
  const addBody = (items: readonly SessionSearchItem[] | undefined) => {
    if (!items) return
    for (const item of items) {
      const previous = hits.get(item.sessionId)
      if (previous?.body === undefined) hits.set(item.sessionId, { ...previous, body: item })
    }
  }
  const addHistory = (items: HistorySearchPage['items'] | undefined) => {
    if (!items) return
    for (const item of items) {
      const previous = hits.get(item.sessionId)
      if (previous?.history === undefined) hits.set(item.sessionId, { ...previous, history: item.snippet })
    }
  }
  if (firstReady === 'history') {
    addHistory(historyPage?.items)
    addBody(bodyItems)
  } else {
    addBody(bodyItems)
    addHistory(historyPage?.items)
  }
  return {
    items: [...hits].map(([sessionId, match]): SessionSearchItem => {
      if (match.body && match.history === undefined) return { ...match.body }
      if (!match.body) return { sessionId, field: 'prompt', snippet: match.history ?? '', highlights: [] }
      const historySnippet = match.history ?? ''
      const snippet = [historySnippet, match.body.snippet].filter(Boolean).join(' · ')
      const isTitle = match.body.field === 'title'
      const offset = historySnippet && match.body.snippet ? historySnippet.length + 3 : 0
      const highlights = !isTitle && match.body.highlights
        ? match.body.highlights.map(({ start, end }) => ({ start: start + offset, end: end + offset }))
        : []
      return {
        sessionId,
        field: isTitle ? 'prompt' : match.body.field,
        snippet,
        highlights,
        ...(match.body.title === undefined ? {} : { title: match.body.title }),
      }
    }),
    hasMore: (body.status === 'ready' && body.hasMore) || !!(historyPage?.hasMore),
  }
}

export function searchFeedback({ body, history }: SearchLanes, rowCount: number) {
  const indexing = (body.status === 'ready' || body.status === 'pending')
    && !body.complete
    && (body.progress?.state ?? 'indexing') === 'indexing'
  const pending = body.status === 'pending' || history.status === 'pending' || indexing
  const timedOut = body.status === 'timeout' || history.status === 'timeout'
  const failed = body.status === 'error'
  const metadataOnly = !pending && !timedOut && !failed && rowCount === 0
    && body.status === 'unavailable' && history.status === 'unavailable'
  const noMatches = !pending && !timedOut && !failed && !metadataOnly && rowCount === 0
  return { pending, timedOut, failed, metadataOnly, noMatches }
}
