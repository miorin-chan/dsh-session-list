import type { Context } from '@deepseek-ai/cordis'

/** Optional read-only service provided by dsh-session-draft. */
export interface DraftSource {
  getSnapshot(): ReadonlySet<string>
  subscribe(listener: () => void): () => void
}

export const DRAFT_SERVICE = 'sessionDraftIndicators'
const empty: ReadonlySet<string> = new Set()

function readDraftSource(scope: Context): DraftSource | undefined {
  try {
    const value = scope.get(DRAFT_SERVICE) as Partial<DraftSource> | undefined
    if (typeof value?.getSnapshot === 'function' && typeof value.subscribe === 'function') {
      return value as DraftSource
    }
  } catch { /* A withdrawing service can be inaccessible during lookup. */ }
}

export function connectDrafts(ctx: Context): DraftSource {
  let source: DraftSource | undefined
  const listeners = new Set<() => void>()
  const notify = () => { for (const listener of listeners) listener() }

  ctx.inject([DRAFT_SERVICE], scope => {
    const candidate = readDraftSource(scope)
    if (!candidate) return
    scope.effect(() => {
      let unsubscribe: () => void
      try { unsubscribe = candidate.subscribe(notify) } catch { return () => {} }
      if (typeof unsubscribe !== 'function') return () => {}
      source = candidate
      notify()
      return () => {
        try { unsubscribe() } finally {
          if (source === candidate) {
            source = undefined
            notify()
          }
        }
      }
    })
  })

  return {
    getSnapshot: () => {
      try {
        const value = source?.getSnapshot()
        if (value && typeof value.has === 'function' && typeof value[Symbol.iterator] === 'function'
          && typeof value.size === 'number' && !('get' in value)) return value
      } catch { /* An unavailable indicator must not break either session list. */ }
      return empty
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}
