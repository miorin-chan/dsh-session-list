import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import { Context } from '@deepseek-ai/cordis'
import { ARCHIVE_VIEWER_SERVICE, requestArchive } from '@miorin/dsh-session-list/archive'
import { attentionReason, needsAttention, sessionActivity } from '@miorin/dsh-session-list/attention'
import { hasSessionRow, isListedSession, mainRowId, mainSessionId } from '@miorin/dsh-session-list/catalog'
import { connectDrafts, DRAFT_SERVICE } from '@miorin/dsh-session-list/drafts'
import {
  LIST_PREFERENCE_KEYS, NEXT_LIST_VIEW, isListView, readListFlag, writeListFlag,
} from '@miorin/dsh-session-list/preferences'
import { asArchiveFilter, createOrdinaryListSource, isGroupBy } from '@miorin/dsh-session-list/scope'
import {
  createHistorySearch, INITIAL_SEARCH_LANES, isSearchArchive, mergeSearchPages, runSearchLanes,
  TITLE_SEARCH_SERVICE, updateSearchLanes,
} from '@miorin/dsh-session-list/search'

test('the physical conversation, selected sidebar parent and eligible navigation targets differ', () => {
  const byId = {
    a: { id: 'a', blank: true },
    b: { id: 'b', origin: 'side', parentId: 'a' },
    c: { id: 'c', origin: 'subagent', parentId: 'b', retainedBy: { mainView: 1 } },
  }
  assert.equal(mainSessionId(byId), 'c')
  assert.equal(mainRowId({ byId }), 'a')
  assert.equal(hasSessionRow(byId.a), true)
  assert.equal(isListedSession(byId.a), false)
  assert.equal(isListedSession({ origin: 'session', blank: false }), true)
  for (const row of [undefined, null, false, byId.b, byId.c]) {
    assert.equal(hasSessionRow(row), false)
    assert.equal(isListedSession(row), false)
  }
  byId.b.parentId = 'c'
  assert.equal(mainRowId({ byId }), undefined)
  byId.b.parentId = 'missing'
  assert.equal(mainRowId({ byId }), undefined)
  byId.c.retainedBy.mainView = 0
  assert.equal(mainSessionId(byId), undefined)
})

test('live child activity has priority over pinned and selected rows, archives never add activity', () => {
  const list = {
    byId: { a: { running: true }, b: { running: true }, c: { running: true } },
    projectionsBySession: { a: { values: { subagentCatalog: [{ id: 'b' }, { id: 'c' }] } } },
  }
  const statuses = new Map([['a', { running: false }], ['b', { running: false }]])
  const context = { list, statuses, current: 'a', pinned: new Set(['a']), drafts: new Set() }
  assert.deepEqual(sessionActivity('a', list, statuses), {
    ownRunning: false, running: true, runningSubagentCount: 1, waiting: undefined, unread: false,
  })
  assert.equal(attentionReason('a', context), 'activity')
  assert.equal(attentionReason('a', context, true), 'current')
  statuses.set('c', { running: false })
  assert.equal(attentionReason('a', context), 'pinned')
  context.pinned.clear()
  assert.equal(attentionReason('a', context), 'current')
  assert.equal(attentionReason('a', { ...context, current: undefined }), undefined)
  context.drafts.add('a')
  assert.equal(attentionReason('a', context), 'activity')
  assert.equal(needsAttention('missing', context), false)
})

test('list views use the same cycle and device changes notify once only after a successful write', () => {
  assert.deepEqual(['all', 'collapsed', 'attention', 'toString', '__proto__', ''].map(isListView),
    [true, true, true, false, false, false])
  assert.equal(NEXT_LIST_VIEW[NEXT_LIST_VIEW[NEXT_LIST_VIEW.all]], 'all')
  const values = new Map()
  const store = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }
  for (const key of Object.values(LIST_PREFERENCE_KEYS)) {
    assert.equal(writeListFlag(undefined, key, true), false)
    assert.equal(readListFlag(undefined, key), false)
    values.set(key, 'TRUE')
    assert.equal(readListFlag(store, key), false)
    const events = []
    const notify = event => events.push(event)
    assert.equal(writeListFlag(store, key, true, notify), true)
    assert.equal(writeListFlag(store, key, true, notify), true)
    assert.equal(readListFlag(store, key), true)
    assert.equal(writeListFlag({ ...store, setItem() { throw Error('blocked') } }, key, false, notify), false)
    assert.deepEqual(events, [{ key, oldValue: 'TRUE', newValue: 'true', storageArea: store }])
    assert.equal(writeListFlag(store, key, false, () => { throw Error('blocked') }), false)
    assert.equal(readListFlag(store, key), false)
  }
})

test('activation accepts only a synchronous boolean and resolves the current provider for every click', async () => {
  let service
  const ctx = { get(name) { assert.equal(name, ARCHIVE_VIEWER_SERVICE); return service } }
  assert.equal(requestArchive(ctx, 'a'), undefined)
  service = { id: 'a', open(id) { return this.id === id } }
  assert.equal(requestArchive(ctx, 'a'), true)
  assert.equal(requestArchive(ctx, 'b'), false)
  for (const open of [1, () => 1, async () => true, async () => { throw Error('late') }, () => { throw Error('disposed') }]) {
    service = { open }
    assert.equal(requestArchive(ctx, 'a'), undefined)
  }
  assert.equal(requestArchive({ get() { throw Error('gone') } }, 'a'), undefined)
  await settle()
})

test('draft observers tolerate late, retired and malformed sources and release all subscriptions', async () => {
  const root = new Context()
  let drafts
  const client = root.plugin(ctx => { drafts = connectDrafts(ctx) })
  await client
  const empty = drafts.getSnapshot()
  const seen = []
  const stop = drafts.subscribe(() => seen.push([...drafts.getSnapshot()]))
  const listeners = new Set()
  let value = new Set(['draft'])
  const plugin = root.plugin(ctx => {
    ctx.provide(DRAFT_SERVICE, {
      getSnapshot() { if (!value) throw Error('revoked'); return value },
      subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    })
  })
  await plugin
  await settle()
  assert.equal(drafts.getSnapshot(), value)
  for (value of [['bad snapshot'], { has: () => true }, new Map(), null]) assert.equal(drafts.getSnapshot(), empty)
  value = new Set(['other'])
  for (const fn of listeners) fn()
  await plugin.dispose()
  await settle()
  assert.deepEqual(seen, [['draft'], ['other'], []])
  assert.equal(listeners.size, 0)
  assert.equal(drafts.getSnapshot(), empty)
  for (const subscribe of [null, () => undefined, () => { throw Error('detached') }]) {
    const broken = root.plugin(ctx => { ctx.provide(DRAFT_SERVICE, { getSnapshot: () => value, subscribe }) })
    await broken
    await settle()
    assert.equal(drafts.getSnapshot(), empty)
    await broken.dispose()
  }
  stop()
  await client.dispose()
})

test('missing grouping does not erase valid exclusions and a throwing provider can be replaced', () => {
  const base = { excludedIds: new Set(['a']), archiveFilter: 'only', viewingArchiveId: null }
  let current = { ...base, groupBy: 'invalid' }
  let entry = { inject: () => ({ ordinaryListScope: {
    getSnapshot() { if (!current) throw Error('gone'); return current }, subscribe() { return () => {} },
  } }) }
  let changed
  const source = createOrdinaryListSource({
    entriesOfSlot: () => [entry], subscribe(_, fn) { changed = fn; return () => { changed = undefined } },
  })
  const stop = source.subscribe(() => {})
  assert.deepEqual(source.getSnapshot(), base)
  const live = { ...base, groupBy: 'workspace-tree' }
  current = live
  assert.deepEqual(source.getSnapshot(), live)
  assert.equal(source.getSnapshot(), source.getSnapshot())
  current = undefined
  assert.equal(source.getSnapshot(), undefined)
  entry = { inject: () => ({ ordinaryListScope: { getSnapshot: () => live, subscribe: () => () => {} } }) }
  changed()
  assert.deepEqual(source.getSnapshot(), live)
  assert.equal(isGroupBy('unknown'), false)
  assert.equal(asArchiveFilter('archived'), 'default')
  stop()
  assert.equal(changed, undefined)
})

test('a provider with a broken subscription cannot freeze the title badge on a stale grouping', () => {
  const snapshot = { excludedIds: new Set(), archiveFilter: 'only', viewingArchiveId: null, groupBy: 'flat' }
  let changed
  let entry = { inject: () => ({ ordinaryListScope: {
    getSnapshot: () => snapshot, subscribe() { throw Error('detached') },
  } }) }
  const source = createOrdinaryListSource({
    entriesOfSlot: () => [entry], subscribe(_, fn) { changed = fn; return () => { changed = undefined } },
  })
  const stop = source.subscribe(() => {})
  assert.equal(source.getSnapshot(), undefined)
  entry = { inject: () => ({ ordinaryListScope: { getSnapshot: () => snapshot, subscribe: () => () => {} } }) }
  changed()
  assert.deepEqual(source.getSnapshot(), snapshot)
  stop()
})

test('broken history responses leave the first native excerpt and the native page limit intact', async () => {
  const hit = { sessionId: 'a', field: 'prompt' as const, snippet: 'original', highlights: [] }
  const body = async function* () {
    yield { type: 'matches' as const, items: [hit, { ...hit, snippet: 'duplicate' }] }
    yield { type: 'done' as const, hasMore: true, available: true, complete: true }
  }
  const ctx = new Context()
  const searchHistory = createHistorySearch(ctx)
  for (const response of [null, { status: 'ready', items: null }, { status: 'ready', items: [null], hasMore: false }]) {
    const remove = ctx.provide(TITLE_SEARCH_SERVICE, { searchHistory: async () => response })
    let lanes = INITIAL_SEARCH_LANES
    runSearchLanes('term', 'only', new AbortController().signal, body, searchHistory,
      patch => { lanes = updateSearchLanes(lanes, patch) })
    await settle()
    assert.equal(lanes.history.status, 'unavailable')
    assert.deepEqual(mergeSearchPages(lanes), { items: [hit], hasMore: true })
    remove()
  }
  assert.equal(searchHistory('term', new AbortController().signal, 'all'), undefined)
  assert.deepEqual(['all', 'archived', 'unarchived', 'default', null].map(isSearchArchive), [true, true, true, false, false])
})

test('searchStream preserves partial hits across inactivity timeout, handles unavailable and errors without noMatches, and retries indexing', async t => {
  const { searchFeedback } = await import('@miorin/dsh-session-list/search')
  const partial = { sessionId: 'p1', snippet: 'partial body' }

  // 1. Inactivity timeout preserves partial hits received before the stall.
  const stalled = new AbortController()
  let stalledLanes = INITIAL_SEARCH_LANES
  runSearchLanes('needle', 'default', stalled.signal, async function* (_req, signal) {
    yield { type: 'matches', items: [partial] }
    await new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
  }, () => undefined, patch => { stalledLanes = updateSearchLanes(stalledLanes, patch) }, 25)
  await new Promise(resolve => setTimeout(resolve, 60))
  assert.equal(stalledLanes.body.status, 'timeout')
  assert.deepEqual(mergeSearchPages(stalledLanes).items, [partial])
  assert.equal(searchFeedback(stalledLanes, 1).timedOut, true)
  stalled.abort()

  // 2. available: false reports metadataOnly rather than noMatches when rowCount is 0.
  let unavailLanes = INITIAL_SEARCH_LANES
  runSearchLanes('needle', 'default', new AbortController().signal, async function* () {
    yield { type: 'done', available: false, complete: true, hasMore: false }
  }, () => undefined, patch => { unavailLanes = updateSearchLanes(unavailLanes, patch) })
  await settle()
  assert.deepEqual(searchFeedback(unavailLanes, 0), {
    pending: false, timedOut: false, failed: false, metadataOnly: true, noMatches: false,
  })

  // 3. Stream error reports failed=true and noMatches=false.
  let errLanes = INITIAL_SEARCH_LANES
  runSearchLanes('needle', 'default', new AbortController().signal, async function* () {
    throw new Error('boom')
  }, () => undefined, patch => { errLanes = updateSearchLanes(errLanes, patch) })
  await settle()
  assert.deepEqual(searchFeedback(errLanes, 0), {
    pending: false, timedOut: false, failed: true, metadataOnly: false, noMatches: false,
  })

  // 4. Incomplete indexing stream retries with continuation: true until complete.
  const requests = []
  const retryCtrl = new AbortController()
  let retryLanes = INITIAL_SEARCH_LANES
  runSearchLanes('needle', 'only', retryCtrl.signal, async function* (req) {
    requests.push(req)
    if (requests.length === 1) {
      yield { type: 'matches', items: [partial] }
      yield { type: 'done', available: true, complete: false, hasMore: false, progress: { state: 'indexing' } }
    } else {
      yield { type: 'matches', items: [partial, { sessionId: 'p2', snippet: 'indexed later' }] }
      yield { type: 'done', available: true, complete: true, hasMore: false, progress: { state: 'settled' } }
    }
  }, () => undefined, patch => { retryLanes = updateSearchLanes(retryLanes, patch) }, 500, {
    retryMs: 10, retryMaxMs: 20,
  })
  await new Promise(resolve => setTimeout(resolve, 60))
  assert.equal(requests.length, 2)
  assert.equal(requests[0].archived, 'only')
  assert.equal(requests[0].continuation, undefined)
  assert.equal(requests[1].continuation, true)
  assert.equal(retryLanes.body.status, 'ready')
  assert.equal(retryLanes.body.complete, true)
  assert.equal(mergeSearchPages(retryLanes).items.length, 2)
  retryCtrl.abort()
  t.after(() => {})
})

test('helper subpath exports resolve to compiled dist .js and .d.ts files', async () => {
  const { existsSync, readFileSync } = await import('node:fs')
  const { resolve } = await import('node:path')
  const root = resolve(import.meta.dirname, '..')
  const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
  assert.ok(pkg.files.includes('dist'), 'package.json files must include dist')
  for (const [subpath, target] of Object.entries(pkg.exports)) {
    if (subpath === '.' || subpath === './testing') continue
    assert.equal(typeof target, 'object', `${subpath} should use conditional exports`)
    assert.match(target.default, /^\.\/dist\/[^/]+\.js$/, `${subpath} default export must be compiled JS`)
    assert.match(target.types, /^\.\/dist\/[^/]+\.d\.ts$/, `${subpath} types export must be compiled .d.ts`)
    assert.ok(existsSync(resolve(root, target.default)), `${target.default} must exist`)
    assert.ok(existsSync(resolve(root, target.types)), `${target.types} must exist`)
  }
})

test('deletingSessionIds hides open archives and prevents deleted ACP targets from becoming local rows', async () => {
  const { build } = await import('esbuild')
  const { resolve } = await import('node:path')
  const root = resolve(import.meta.dirname, '..')
  const load = async (entry: string) => {
    const res = await build({ entryPoints: [resolve(root, entry)], write: false, bundle: true, format: 'esm', platform: 'node' })
    return import(`data:text/javascript;base64,${Buffer.from(res.outputFiles[0].contents).toString('base64')}`)
  }
  const { visibleArchive } = await load('src/archive.ts')
  const { emptyCatalog, projectConversations } = await load('src/conversations.ts')
  const list = {
    ids: ['live', 'gone-soon'],
    byId: {
      live: { id: 'live', title: 'Live', origin: 'session', blank: false, updatedAt: 2, retainedBy: {} },
      'gone-soon': { id: 'gone-soon', title: 'Gone soon', origin: 'session', blank: false, updatedAt: 1, retainedBy: {} },
    },
    phase: 'ready',
    projectionsBySession: {},
  }
  assert.equal(visibleArchive(list, ['gone-soon'], 'gone-soon', []), 'gone-soon')
  assert.equal(visibleArchive(list, ['gone-soon'], 'gone-soon', ['gone-soon']), null)

  const snapshot = {
    items: [
      { id: 'c1', targetId: 'gone-soon', title: 'Deleting', label: 'ACP', state: 'idle', updatedAt: 10 },
      { id: 'c2', targetId: 'already-gone', title: 'Deleted', label: 'ACP', state: 'idle', updatedAt: 9 },
      { id: 'c3', title: 'Local only', label: 'ACP', state: 'idle', updatedAt: 8 },
    ],
  }
  const projected = projectConversations(emptyCatalog, snapshot, list, [], {
    pinnedSessionIds: [],
    archivedSessionIds: [],
    deletingSessionIds: ['gone-soon', 'already-gone'],
    archivedFilter: 'default',
  })
  assert.deepEqual(projected.rows.map(row => row.id), ['acp:c3'])
  assert.deepEqual([...projected.targets], [])
})
