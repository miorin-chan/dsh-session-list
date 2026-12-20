import assert from 'node:assert/strict'
import test from 'node:test'
import { act, create } from 'react-test-renderer'
import { ACTION, BROWSER, SERVICE, browserProps, fixture, loadClient, settle, source } from './fixture.mts'
import { createOrdinaryListSource } from '../../../plugins/dsh-session-list-toggle/src/client/ordinary-list-source.ts'
import { ordinarySessions, sessionVisibility } from '../../../plugins/dsh-session-list-toggle/src/client/attention.ts'

// Workspace-only check. Both clients are prebuilt, independent plugin envelopes.
// Only fake catalogs and a counted Session reference are available to them.
const clients = {
  archive: await loadClient('dsh-archived-session-viewer'),
  watched: await loadClient('dsh-watched-sessions'),
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.requestAnimationFrame = cb => setImmediate(cb)
globalThis.cancelAnimationFrame = clearImmediate
window.addEventListener = window.removeEventListener = () => {}
window.localStorage = { getItem: key => key === 'dsh.watched-sessions.v1' ? '["watched"]' : null }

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
        assert.deepEqual(options.facets, { conversation: true })
        retains++
        return { ready: Promise.resolve({ session: { getSnapshot: () => ({ openState: 'open' }) } }),
          release() { releases++ } }
      },
    })
    ctx.provide('workspaces', { list: source(data.workspaces) })
    ctx.provide('remoteAccess', { source: () => permission })
    ctx.provide('layout', { panelInfo, selectPanel(activePanelId) {
      viewing.set(activePanelId)
      panelInfo.set({ activePanelId })
    } })
    ctx.provide('locale', { register: () => () => {}, bind: () => key => key })
    ctx.provide('contextMenus', { register(item) { menu.add(item); return () => menu.delete(item) } })
    const sourceOfList = createOrdinaryListSource(slots)
    const stopSource = sourceOfList.subscribe(() => {})
    const stops = new Map()
    async function enable(role) {
      // SlotCore implements resolution, declaration and removal. The renderer
      // normally associates these injection disposers with the plugin fiber.
      const effects = new Set<() => void>()
      slots.inject = (name, install) => {
        assert.ok(slots.spec(name), name)
        const dispose = install()
        const remove = () => { if (effects.delete(remove)) dispose?.() }
        effects.add(remove)
        return remove
      }
      const fiber = await ctx.plugin(clients[role])
      stops.set(role, async () => {
        for (const off of effects) off()
        await fiber.dispose()
        await settle()
        stops.delete(role)
      })
      await settle()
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
      if (first === 'archive') await act(async () => { assert.equal(ctx.get(SERVICE).open('a'), true) })
      await act(async () => enable(first === 'archive' ? 'watched' : 'archive'))
      await render()
      assert.equal(f.winner().inject().role, 'watched')
      assert.equal(menu.size, 2)
      assert.equal(slots.entriesOfSlot(`dsh-session-list.watched.${ACTION}`).length, 1)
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
      assert.equal(rows('b').length, 0)
      assert.equal(retains, 1)
      assert.equal(releases, 0)
      await act(async () => stops.get(first)())
      await render()
      assert.equal(menu.size, 1)
      assert.equal(rows('watched').length, 1)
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
