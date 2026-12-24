import assert from 'node:assert/strict'
import test from 'node:test'
import { ACTION, BROWSER, SERVICE, fixture, loadList, settle } from './fixture.mts'

for (const order of [
  ['acp', 'archive', 'watched'], ['acp', 'watched', 'archive'], ['archive', 'acp', 'watched'],
  ['archive', 'watched', 'acp'], ['watched', 'acp', 'archive'], ['watched', 'archive', 'acp'],
]) {
  test(`one winner shares the same live catalog across ${order.join(' → ')}`, async () => {
    const f = fixture()
    const removeHost = f.host()
    const original = f.winner()
    const stops = new Map()
    function verify() {
      assert.equal(f.slots.entriesOfSlot(BROWSER).length, 1)
      assert.equal(f.slots.entries(BROWSER).length, stops.size + 1)
      if (!stops.size) { assert.equal(f.winner(), original); return }
      const binding = f.winner().inject()
      assert.equal(binding.role, stops.has('watched') ? 'watched' : stops.has('archive') ? 'archive' : 'acp')
      assert.equal(binding.catalogSource.getSnapshot(), stops.has('acp') ? f.catalog : undefined)
      assert.equal(binding.archive.getSnapshot(), stops.has('archive') ? f.viewer : undefined)
      assert.equal(f.menus(), stops.has('watched') ? 1 : 0)
      assert.equal(f.catalog.size(), 0, 'registrations do not subscribe to the catalog before rendering')
    }
    for (const role of order) {
      const withdraw = role === 'archive' ? f.ctx.provide(SERVICE, f.viewer) : undefined
      const stop = f.mount(role)
      stops.set(role, () => { stop(); withdraw?.() })
      await settle()
      verify()
    }
    for (const role of order) {
      stops.get(role)()
      stops.delete(role)
      await settle()
      verify()
    }
    removeHost()
    f.shell()
  })
}

test('an earlier provider withdraws on unfamiliar priority and resumes when the ACP browser stops', async () => {
  const f = fixture()
  const removeHost = f.host()
  const legacy = f.mount('archive')
  const oldEntry = f.winner()
  legacy()
  const register = () => f.slots.register({ name: BROWSER, priority: -1, children: oldEntry.children }, () => null)
  let release = register()
  const unwatch = f.slots.subscribe(BROWSER, () => {
    const unknown = f.slots.entries(BROWSER).some(entry => entry.options.priority === -0.5)
    if (unknown && release) { release(); release = undefined }
    if (!unknown && !release) release = register()
  })
  const stop = f.mount('acp')
  await settle()
  assert.equal(f.winner().inject().catalog, f.catalog)
  assert.equal(f.slots.entries(BROWSER).length, 2)
  stop()
  await settle()
  assert.equal(f.winner().options.priority, -1)
  unwatch()
  release()
  removeHost()
  f.shell()
})

for (const first of ['archive', 'watched']) {
  for (const stopFirst of ['archive', 'watched']) {
    test(`independent bundles, ${first} loads and ${stopFirst} stops first`, async () => {
      const f = fixture()
      const removeHost = f.host()
      const original = f.winner()
      const stops = new Map()
      let withdraw
      for (const role of [first, first === 'archive' ? 'watched' : 'archive']) {
        if (role === 'archive') withdraw = f.ctx.provide(SERVICE, f.viewer)
        stops.set(role, f.mount(role))
        await settle()
        assert.equal(f.winner().options.priority, stops.has('watched') ? -2 : -1)
        assert.equal(f.winner().store, f.store)
        assert.equal(f.winner().inject().hooks, f.hooks)
        assert.equal(f.slots.entries(BROWSER).length, stops.size + 1)
        assert.equal(f.menus(), stops.has('watched') ? 1 : 0)
      }
      assert.equal(f.slots.entriesOfSlot(BROWSER).length, 1)
      const binding = f.winner().inject()
      assert.equal(binding.archive.getSnapshot(), f.viewer)
      assert.equal(binding.archive.open('a'), true)
      assert.equal(f.viewing.getSnapshot(), 'a')
      assert.equal(f.viewing.size(), 0, 'the unrendered providers must not subscribe to the selection')
      binding.ordinaryListScope.publish({ excludedIds: new Set(), archiveFilter: 'default', viewingArchiveId: 'a' })
      stops.get(stopFirst)()
      if (stopFirst === 'archive') withdraw()
      await settle()
      assert.equal(f.slots.entries(BROWSER).length, 2)
      if (stopFirst === 'watched') {
        assert.equal(f.winner().options.priority, -1)
        assert.equal(f.menus(), 0)
        assert.equal(binding.ordinaryListScope.getSnapshot(), undefined)
        assert.equal(f.winner().inject().archive.getSnapshot().viewing.getSnapshot(), 'a')
        withdraw()
      } else {
        assert.equal(f.winner().options.priority, -2)
        assert.equal(f.winner().inject().archive, binding.archive)
        assert.equal(binding.archive.getSnapshot(), undefined)
        assert.equal(binding.archive.open('a'), false)
      }
      stops.get(stopFirst === 'archive' ? 'watched' : 'archive')()
      await settle()
      assert.deepEqual(f.slots.entries(BROWSER), [original])
      assert.equal(f.menus(), 0)
      assert.equal(binding.archive.open('b'), false, 'a stale row cannot open a viewer after teardown')
      assert.deepEqual(f.archiveOpens, ['a'])
      removeHost()
      f.shell()
    })
  }
}

test('late host, host replacement, competing providers and malformed bindings leave the ledger intact', async t => {
  const warning = t.mock.method(console, 'warn', () => {})
  const f = fixture()
  const archive = f.mount('archive')
  const watched = f.mount('watched')
  assert.equal(f.winner(), undefined)
  const invalid = f.host({ inject: () => { throw Error('unsupported contract') } })
  await settle()
  assert.equal(warning.mock.callCount(), 2)
  assert.match(warning.mock.calls[0].arguments[1].message, /unsupported contract/)
  assert.equal(f.slots.entries(BROWSER).length, 1)
  assert.equal(f.menus(), 0)
  invalid()
  const missingAction = f.host({
    inject: () => ({ ...f.actions, deleteWorkspace: undefined, hooks: f.hooks, searchResultLimit: 20 }),
  })
  await settle()
  assert.equal(f.slots.entries(BROWSER).length, 1)
  assert.equal(f.menus(), 0)
  missingAction()
  const remove = f.host()
  await settle()
  const before = f.winner()
  assert.equal(before.options.priority, -2)
  const other = f.slots.register({ name: BROWSER, priority: -3 }, () => null)
  await settle()
  assert.equal(f.winner().options.priority, -3)
  assert.equal(f.slots.entries(BROWSER).length, 2)
  assert.equal(f.menus(), 0)
  other()
  await settle()
  assert.equal(f.winner().options.priority, -2)
  assert.notEqual(f.winner(), before)
  remove()
  await settle()
  assert.equal(f.winner(), undefined)
  const newStore = { ...f.store }
  const replacement = f.host({ store: newStore })
  await settle()
  assert.equal(f.slots.entries(BROWSER).length, 3)
  for (const entry of f.slots.entries(BROWSER)) assert.equal(entry.store, newStore)
  watched()
  archive()
  replacement()
  f.shell()
})

test('a partial mount is rolled back once and retries when the host is replaced', async t => {
  const f = fixture()
  const remove = f.host()
  const warning = t.mock.method(console, 'warn', () => {})
  let attempts = 0
  const stop = loadList().mountSessionList(f.ctx, {
    role: 'watched', section: {}, styles: '', searchTimedOut: () => '',
    mountMenu() {
      if (++attempts === 1) throw Error('menu unavailable')
      return () => {}
    },
  })
  await settle()
  assert.equal(attempts, 1)
  assert.equal(warning.mock.callCount(), 1)
  assert.equal(f.slots.entries(BROWSER).length, 1)
  assert.equal(f.slots.spec(`dsh-session-list.watched.${ACTION}`), undefined)
  remove()
  const replacement = f.host()
  await settle()
  assert.equal(attempts, 2)
  assert.equal(f.winner().options.priority, -2)
  stop()
  replacement()
  f.shell()
})
