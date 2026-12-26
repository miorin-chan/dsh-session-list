import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { act, create } from 'react-test-renderer'
import { connectDrafts } from '@miorin/dsh-session-list/drafts'
import { ARCHIVE_FILTER_SERVICE } from '@miorin/dsh-session-list/scope'
import { createHistorySearch } from '@miorin/dsh-session-list/search'
import { browserProps, enableClient, enableSwitcher, fixture, loadClient, settle } from './fixture.mts'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.requestAnimationFrame = cb => setImmediate(cb)
globalThis.cancelAnimationFrame = clearImmediate
window.addEventListener = window.removeEventListener = () => {}

function setup(t) {
  const f = fixture()
  const removeHost = f.host()
  f.ctx.provide('locale', { register: () => () => {}, bind: () => (key, params) => params?.title ?? key })
  t.after(() => { removeHost(); f.shell() })
  return f
}

test('shipped draft and subtitle extensions follow both browsers and release their mirrored rows', async t => {
  const f = setup(t)
  const { ctx, slots } = f
  const { workspaces } = browserProps(f, 'flat')
  window.localStorage = {
    length: 1, key: () => 'dsh.conversation.live', getItem: () => JSON.stringify({ draft: 'unsent' }),
  }
  // The factory belongs to the renderer. These browsers only use registered native slots.
  slots.registerFactory = () => () => {}
  const drafts = connectDrafts(ctx)
  const removeArchive = f.mount('archive')
  const stopDraft = await enableClient(f, await loadClient('dsh-session-draft'))
  const stopLabel = await enableClient(f, await loadClient('dsh-session-workspace-label'))
  const removeWatched = f.mount('watched')
  await settle()
  assert.deepEqual([...drafts.getSnapshot()], ['live'])
  const entry = (role, kind) => slots.entriesOfSlot(`${role ? `dsh-session-list.${role}.` : ''}sidebar.session.row.${kind}`)
  const props = { sessionId: 'live', t: key => key, useWorkspaces: fn => fn(workspaces), useStore: fn => fn({ groupBy: 'flat' }) }
  // The workspace label looks for its row in the DOM, which this renderer does not have.
  const createNodeMock = () => ({ closest: () => null })
  let tree
  for (const role of ['watched', 'archive']) {
    for (const kind of ['leading', 'trailing', 'hover']) {
      const [copy] = entry(role, kind)
      const draft = kind === 'leading'
      assert.equal(entry(role, kind).length, 1)
      assert.equal(copy.options.id, draft ? 'dsh-session-draft' : 'dsh-session-workspace-label.flat-workspace')
      if (!draft) assert.equal(copy.store, f.store)
      await act(async () => { tree = create(createElement(copy.component, props), { createNodeMock }) })
      if (draft) assert.equal(tree.root.findByType('svg').props['data-dsh-session-draft'], '')
      else {
        assert.deepEqual(tree.root.findByType('bdi').children, ['Parent'])
        assert.equal(tree.root.findByType('span').props['data-dsh-session-workspace'], kind === 'hover' ? 'hover' : 'subtitle')
        if (role === 'watched') {
          await act(async () => tree.update(createElement(copy.component, { ...props, dshWatchedRow: true })))
          assert.equal(tree.toJSON(), null)
        }
        await act(async () => tree.update(createElement(copy.component, { ...props, useStore: fn => fn({ groupBy: 'workspace' }) })))
        assert.equal(tree.toJSON(), null)
      }
      await act(async () => tree.unmount())
    }
  }
  await stopLabel()
  assert.equal(entry('archive', 'leading').length, 1)
  await stopDraft()
  assert.equal(drafts.getSnapshot().size, 0)
  for (const role of ['', 'watched', 'archive']) {
    for (const kind of ['leading', 'trailing', 'hover']) assert.equal(entry(role, kind).length, 0)
  }
  removeWatched()
  removeArchive()
})

test('shipped title history attaches to both mounted lists and the switcher and can be withdrawn', async t => {
  const f = setup(t)
  const { ctx } = f
  ctx.provide('contextMenus', { register: () => () => {} })
  ctx.provide('sessions', {})
  ctx.provide('uiWorkspace', {})
  ctx.provide('workspaces', {})
  const switcher = await enableSwitcher(f)
  const calls = []
  globalThis.document = { baseURI: 'https://history.invalid/sandbox/' }
  t.after(() => { delete globalThis.document })
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(String(url))
    return Response.json({ items: [{ sessionId: 'live', title: 'Old title' }], hasMore: false })
  })
  const removeArchive = f.mount('archive')
  await settle()
  const archive = f.winner().inject().searchHistory
  const removeWatched = f.mount('watched')
  await settle()
  const watched = f.winner().inject().searchHistory
  const direct = createHistorySearch(ctx)
  const signal = new AbortController().signal
  assert.equal(archive('old', signal, 'archived'), undefined)
  const stop = await enableClient(f, await loadClient('dsh-session-title-history'))
  for (const [search, filter] of [[archive, 'archived'], [watched, 'unarchived'], [switcher.actions.searchHistory, 'all']]) {
    assert.deepEqual(await search('old', signal, filter), {
      status: 'ready', items: [{ sessionId: 'live', snippet: 'Old title' }], hasMore: false,
    })
  }
  const base = 'https://history.invalid/sandbox/api/session-title-history/search?q=old'
  assert.deepEqual(calls, [base + '&archive=archived', base + '&archive=unarchived', base])
  await stop()
  assert.equal(signal.aborted, false)
  for (const search of [archive, watched, direct, switcher.actions.searchHistory]) assert.equal(search('old', signal, 'all'), undefined)
  assert.equal(calls.length, 3)
  await switcher.stop()
  removeWatched()
  removeArchive()
})

test('shipped title badge stops polling while the browser publishes a complete view', async t => {
  const f = setup(t)
  const data = browserProps(f, 'flat')
  const timers = new Map()
  window.localStorage = { getItem: () => null }
  window.setInterval = (fn, ms) => { timers.set(fn, ms); return fn }
  window.clearInterval = id => { timers.delete(id) }
  const stop = await enableClient(f, await loadClient('dsh-workspace-title-badge'))
  const filter = f.ctx.get(ARCHIVE_FILTER_SERVICE)
  const off = filter.subscribe(() => {})
  const header = f.slots.entriesOfSlot('conversation.session.header.actions')[0]
  const grouping = header.inject('live').hooks.flatSidebar
  assert.deepEqual([...timers.values()], [250])
  const remove = f.mount('archive')
  let tree
  await act(async () => { tree = create(data.render()) })
  assert.equal(timers.size, 0)
  assert.equal(grouping.getSnapshot(), 'flat')
  data.stored.groupBy = 'workspace'
  data.stored.archivedFilter = 'only'
  await act(async () => tree.update(data.render()))
  assert.equal(grouping.getSnapshot(), 'workspace')
  assert.equal(filter.getSnapshot(), 'only')
  assert.equal(timers.size, 0)
  await act(async () => tree.unmount())
  remove()
  await settle()
  assert.deepEqual([...timers.values()], [250])
  off()
  assert.deepEqual([...timers.values()], [1000])
  await stop()
  assert.equal(timers.size, 0)
  assert.equal(f.ctx.get(ARCHIVE_FILTER_SERVICE), undefined)
})
