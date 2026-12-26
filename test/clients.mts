import assert from 'node:assert/strict'
import test from 'node:test'
import { act, create } from 'react-test-renderer'
import { ACTION, BROWSER, SERVICE, browserProps, enableClient, enableSwitcher, fixture, loadClient, settle, source } from './fixture.mts'
import { createOrdinaryListSource } from '@miorin/dsh-session-list/scope'
import { ordinarySessions, sessionVisibility } from '../../../plugins/dsh-session-list-toggle/src/client/attention.ts'

// Workspace-only check. Each client is a prebuilt, independent plugin envelope.
// Only fake catalogs and a counted Session reference are available to them.
const clients = {
  archive: await loadClient('dsh-archived-session-viewer'),
  watched: await loadClient('dsh-watched-sessions'),
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.requestAnimationFrame = cb => setImmediate(cb)
globalThis.cancelAnimationFrame = clearImmediate
window.addEventListener = window.removeEventListener = () => {}
window.localStorage = { getItem: key => key === 'dsh.watched-sessions.v1' ? '["watched"]' : null, setItem() {} }

for (const first of ['archive', 'watched']) {
  test(`shipped ${first} first, with a live archive and a watched session`, async () => {
    const f = fixture()
    const { ctx, slots, viewing } = f
    const removeHost = f.host()
    const data = browserProps(f, 'flat')
    const menu = new Set()
    const permission = source(true)
    const panelInfo = source({ activePanelId: null })
    let retains = 0
    let releases = 0
    ctx.provide('sessions', {
      list: source(data.sessions),
      retain(id, options) {
        assert.equal(id, 'a')
        assert.equal(options.source, 'mainView')
        assert.deepEqual(options.facets, { conversation: true })
        retains++
        return { ready: Promise.resolve({ session: { getSnapshot: () => ({ openState: 'open' }) } }),
          release() { releases++ } }
      },
    })
    ctx.provide('workspaces', { list: source(data.workspaces) })
    ctx.provide('uiWorkspace', { openSession(id) {
      assert.equal(id, 'a')
      data.sessions.byId.live.retainedBy = {}
    } })
    ctx.provide('conversation', {})
    ctx.provide('remoteAccess', { source: () => permission })
    ctx.provide('layout', { panelInfo, beginNavigation() {}, selectPanel(activePanelId) {
      panelInfo.set({ activePanelId })
    } })
    ctx.provide('locale', { register: () => () => {}, bind: () => key => key, subscribe: () => () => {} })
    ctx.provide('contextMenus', { register(item) { menu.add(item); return () => menu.delete(item) } })
    const sourceOfList = createOrdinaryListSource(slots)
    const stopSource = sourceOfList.subscribe(() => {})
    const stops = new Map()
    async function enable(role) {
      const stop = await enableClient(f, clients[role])
      stops.set(role, async () => {
        await stop()
        stops.delete(role)
      })
    }
    let tree
    const rows = id => tree.root.findAll(n => n.type === 'div' && n.props['data-row-key'] === `session:${id}`)
    async function render() {
      await act(async () => {
        if (!tree) tree = create(data.render())
        else tree.update(data.render())
      })
      await act(async () => { await settle() })
    }
    try {
      await enable(first)
      await render()
      assert.equal(f.winner().inject().role, first)
      assert.equal(rows('watched').length, 1)
      for (const groupBy of ['workspace', 'workspace-tree', 'flat']) {
        data.stored.groupBy = groupBy
        await render()
        assert.equal(sourceOfList.getSnapshot().groupBy, groupBy)
      }
      if (first === 'archive') await act(async () => { assert.equal(ctx.get(SERVICE).open('a'), true) })
      await act(async () => enable(first === 'archive' ? 'watched' : 'archive'))
      await render()
      assert.equal(f.winner().inject().role, 'watched')
      assert.equal(menu.size, 2)
      // A separately built third provider joins both already-built clients. No consumer recompiles here.
      f.catalog.set({ items: [{ id: 'local', title: 'Local row', label: 'Profile', state: 'running',
        cwd: '/work', description: 'Working', updatedAt: 1000 }] })
      await act(async () => { stops.set('acp', f.mount('acp')); await settle() })
      assert.equal(f.winner().inject().role, 'watched')
      assert.equal(rows('acp:local').length, 1)
      assert.equal(rows('watched').length, 1)
      assert.equal(sourceOfList.getSnapshot().localRows[0].activity, true)
      assert.equal(slots.entriesOfSlot(`dsh-session-list.watched.${ACTION}`).length, 0)
      if (first === 'watched') {
        data.stored.archivedFilter = 'show'
        await render()
        await act(async () => rows('a')[0].props.onClick())
        data.stored.archivedFilter = 'default'
        await render()
      }
      const snapshot = sourceOfList.getSnapshot()
      assert.equal(snapshot.viewingArchiveId, 'a')
      assert.deepEqual([...snapshot.excludedIds], ['watched'])
      const { ids, current } = ordinarySessions(data.sessions, data.workspaces.archivedSessionIds, snapshot, true)
      assert.deepEqual(ids, ['live', ...data.ordinary, 'a'])
      assert.deepEqual(sessionVisibility(data.sessions, data.statuses, data.workspaces, ids, { current }).attention, ['a'])
      assert.equal(rows('watched').length, 1)
      assert.equal(rows('a').length, 1)
      assert.equal(rows('a')[0].props['aria-selected'], true)
      assert.equal(rows('a')[0].props['aria-description'], 'viewHint')
      assert.equal(rows('a')[0].parent.findAllByProps({ children: 'viewHint' }).length, 1)
      assert.equal(rows('b').length, 0)
      assert.equal(retains, 1)
      assert.equal(releases, 0)
      await act(async () => stops.get(first)())
      await render()
      assert.equal(menu.size, 1)
      assert.equal(rows('watched').length, 1)
      assert.equal(rows('acp:local').length, 1)
      assert.equal(f.winner().inject().role, first === 'archive' ? 'watched' : 'archive')
      if (first === 'archive') {
        assert.equal(releases, 1)
        assert.equal(rows('a').length, 0)
        assert.equal(sourceOfList.getSnapshot().viewingArchiveId, null)
      } else {
        assert.equal(releases, 0)
        assert.equal(rows('a')[0].props['aria-selected'], true)
        assert.equal(sourceOfList.getSnapshot().excludedIds.size, 0)
        await act(async () => permission.set(false))
        assert.equal(rows('a').length, 0)
        assert.equal(releases, 1)
      }
    } finally {
      if (tree) await act(async () => tree.unmount())
      for (const stop of stops.values()) await stop()
      stopSource()
      assert.equal(slots.entries(BROWSER).length, 1)
      assert.equal(menu.size, 0)
      removeHost()
      f.shell()
    }
    assert.equal(retains, 1)
    assert.equal(releases, 1)
    assert.deepEqual(f.nativeOpens, [])
  })
}

test('shipped switcher and reference links follow the same archive panel without opening ordinary chats', async () => {
  const f = fixture()
  const { ctx, slots } = f
  const remove = f.host()
  const { sessions, workspaces } = browserProps(f, 'flat')
  const panelInfo = source({ activePanelId: null })
  const permission = source(true)
  const grants = new Set()
  const opened = []
  const evicted = []
  let retained = 0
  ctx.provide('sessions', { list: source(sessions), retain(id) {
    opened.push(id)
    retained++
    return { ready: Promise.resolve({ session: { getSnapshot: () => ({ openState: 'open' }) } }), release() { retained-- } }
  } })
  ctx.provide('layout', { panelInfo, beginNavigation() {}, selectPanel: activePanelId => panelInfo.set({ activePanelId }) })
  ctx.provide('locale', { register: () => () => {}, bind: () => key => key, subscribe: () => () => {} })
  ctx.provide('contextMenus', { register: () => () => {} })
  ctx.provide('workspaces', { list: source(workspaces) })
  ctx.provide('remoteAccess', { source: () => permission })
  ctx.provide('uiWorkspace', { openSession(id) {
    evicted.push(id)
    sessions.byId.live.retainedBy = {}
  } })
  ctx.provide('conversation', {})
  ctx.provide('uiSession', { whenAccess(id, endpoint, allow) {
    assert.equal(id, 'a')
    grants.add(endpoint)
    const off = allow()
    return () => { grants.delete(endpoint); off() }
  } })
  const switcher = await enableSwitcher(f)
  const stopMention = await enableClient(f, await loadClient('dsh-session-mention'))
  const { backlinks } = slots.entriesOfSlot('conversation.chat.turnTail')[0].inject()
  const links = backlinks.observeArchives(['a'])
  const off = links.subscribe(() => {})
  assert.equal(switcher.actions.openArchivedSession('b'), false)
  assert.equal(links.getSnapshot().size, 0)
  const stopArchive = await enableClient(f, clients.archive)
  assert.deepEqual([...grants], ['session/events', 'session/follow'])
  assert.equal(backlinks.open('a', links, 'live'), true)
  await settle()
  assert.equal(ctx.get(SERVICE).viewing.getSnapshot(), 'a')
  assert.equal(switcher.actions.openArchivedSession('b'), true)
  await settle()
  assert.equal(ctx.get(SERVICE).viewing.getSnapshot(), 'b')
  assert.equal(retained, 1)
  await stopArchive()
  assert.equal(retained, 0)
  assert.equal(grants.size, 0)
  assert.equal(links.getSnapshot().size, 0)
  assert.equal(backlinks.open('a', links, 'live'), false)
  assert.equal(switcher.actions.openArchivedSession('b'), false)
  assert.deepEqual(opened, ['a', 'b'])
  assert.deepEqual(evicted, ['a'])
  off()
  await stopMention()
  await switcher.stop()
  remove()
  f.shell()
})
