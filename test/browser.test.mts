import assert from 'node:assert/strict'
import test from 'node:test'
import { create, act } from 'react-test-renderer'
import { browserProps, fixture, SERVICE, settle } from './fixture.mts'

// In-memory React component tests. Use the real DSH tree derivations and row components,
// replacing DOM refs, scheduling and visual primitives with small probes.
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const frames = new Map<number, () => void>()
let nextFrame = 0
globalThis.requestAnimationFrame = fn => { frames.set(++nextFrame, fn); return nextFrame }
globalThis.cancelAnimationFrame = id => frames.delete(id)
async function frame() {
  await act(async () => {
    for (const [id, fn] of [...frames]) { frames.delete(id); fn() }
  })
}

async function setup(t, mode = 'workspace-tree', filter = 'default', role = 'archive', searchSessions?: Function) {
  const f = fixture()
  if (searchSessions) f.actions.searchSessions = searchSessions
  const remove = f.host()
  const stop = f.mount(role)
  const data = browserProps(f, mode, filter)
  let tree
  const scrolled = []
  await act(async () => {
    tree = create(data.render(), {
      createNodeMock(node) {
        const key = node.props['data-row-key']
        if (key) return { focus() {}, scrollIntoView(opts) { scrolled.push([key, opts]) }, getBoundingClientRect: () => ({ left: 4, bottom: 15 }) }
        if (node.type === 'button') return { getBoundingClientRect: () => ({ left: 3, bottom: 10 }), closest: () => null }
        return null
      },
    })
  })
  t.after(async () => {
    await act(async () => tree.unmount())
    assert.equal(f.viewing.size(), 0)
    assert.equal(f.catalog.size(), 0)
    assert.equal(frames.size, 0)
    stop()
    remove()
    f.shell()
  })
  const item = key => tree.root.findAll(node => node.type === 'div' && node.props['data-row-key'] === key)[0]
  const row = id => item(`session:${id}`)
  const archiveStatus = id => row(id).parent.findAll(node => node.type === 'div' && node.props.className?.includes('hoverArchived'))
    .map(node => node.findByType('span').children[0])
  const rows = () => tree.root.findAll(node => node.type === 'div' && node.props['data-row-key']?.startsWith('session:'))
  const selected = () => rows().filter(node => node.props['aria-selected']).map(node => node.props['data-row-key'])
  const ids = () => rows().map(node => node.props['data-row-key'].slice(8))
  const update = () => act(async () => tree.update(data.render()))
  const view = async id => { await act(async () => f.viewing.set(id)); await frame() }
  return { ...f, ...data, item, row, archiveStatus, ids, selected, scrolled, update, view, tree, stop }
}

const conversation = (id, fields = {}) => ({ id, title: `Terminal ${id}`, cwd: '/work/child', updatedAt: 100,
  label: 'Local profile', description: 'Idle', state: 'idle', ...fields })

for (const mode of ['workspace', 'workspace-tree', 'flat']) {
  test(`${mode}: local rows share paging and reveal, with independent identity, menus and keyboard activation`, async t => {
    const f = await setup(t, mode, 'default', 'acp')
    const items = [conversation('live'), conversation('a', { updatedAt: 0, state: 'approval' })]
    await act(async () => f.catalog.set({ items, currentId: 'a' }))
    await frame()
    assert.deepEqual(f.selected(), ['session:acp:a'])
    assert.deepEqual(f.scrolled, [['session:acp:a', { block: 'nearest' }]])
    assert.ok(f.row('chat-62'))
    assert.ok(f.ids().indexOf('acp:live') < f.ids().indexOf('chat-0'))
    assert.equal(f.row('a'), undefined, 'the unrelated archive remains hidden')
    assert.equal(f.row('acp:a').props.draggable, false)
    assert.equal(f.row('acp:a').findAllByType('extension').length, 0)
    const event = { preventDefault() {}, stopPropagation() {}, target: null, currentTarget: null }
    await act(async () => f.row('acp:a').props.onContextMenu({ ...event, clientX: 1, clientY: 2 }))
    assert.equal(f.tree.root.findByType('local-menu').props.id, 'a')
    await act(async () => f.row('acp:a').props.onContextMenu({ ...event, clientX: 15, clientY: 22 }))
    assert.equal(f.tree.root.findByType('local-menu').props.id, 'a', 'opens at a new point')
    await act(async () => f.row('acp:a').props.onContextMenu({ ...event, clientX: 16, clientY: 20 }))
    assert.equal(f.tree.root.findAllByType('local-menu').length, 0, 'second right click at the same point toggles the menu')
    await act(async () => f.row('acp:a').props.onKeyDown({ ...event, key: 'F10', shiftKey: true }))
    assert.equal(f.tree.root.findByType('local-menu').props.id, 'a')
    await act(async () => f.row('acp:a').props.onKeyDown({ ...event, key: 'ContextMenu' }))
    assert.equal(f.tree.root.findAllByType('local-menu').length, 0)
    await act(async () => f.row('acp:a').props.onKeyDown({ ...event, key: 'ContextMenu' }))
    await act(async () => f.tree.root.findByType('local-menu').props.close())
    for (const key of ['Enter', ' ']) await act(async () => f.row('acp:live').props.onKeyDown({ ...event, key }))
    await act(async () => f.row('acp:live').props.onClick())
    await frame()
    assert.deepEqual(f.localOpens, [['live', false], ['live', false], ['live', false]])
    assert.deepEqual(f.selected(), ['session:acp:live'])
    assert.equal(f.scrolled.length, 2, 'reopening an already selected row does not cause another scroll')
    assert.ok(f.accessChecks.every(id => !id.startsWith('acp:')))
    assert.deepEqual(f.nativeOpens, [])
    assert.deepEqual(f.archiveOpens, [])
    assert.deepEqual(f.writes, [])
    if (mode !== 'flat') {
      await act(async () => f.item('workspace:nested').props.onClick())
      assert.equal(f.row('acp:live'), undefined)
      await act(async () => f.catalog.set({ items: [conversation('live')], currentId: 'live' }))
      assert.equal(f.row('acp:live'), undefined, 'stream updates respect a manual fold')
    }
  })
}

test('only legacy records use unique paths and a deleted workspace does not claim a replacement', async t => {
  const f = await setup(t, 'workspace', 'default', 'acp')
  const scope = f.winner().inject().ordinaryListScope
  const items = [conversation('legacy'), conversation('explicit', { workspaceId: 'parent' }),
    conversation('deleted', { workspaceId: 'missing' }), conversation('outside', { cwd: '/elsewhere' })]
  await act(async () => f.catalog.set({ items, currentId: 'deleted' }))
  assert.deepEqual(scope.getSnapshot().localRows.map(row => [row.id, row.group]), [
    ['acp:legacy', 'nested'], ['acp:explicit', 'parent'], ['acp:deleted', ''], ['acp:outside', ''],
  ])
  assert.deepEqual(f.ids(), ['acp:deleted', 'acp:outside'])
  f.workspaces.items = [...f.workspaces.items, { workspaceId: 'duplicate', title: 'Same', path: '/work/child', sessionIds: [] }]
  await f.update()
  assert.equal(scope.getSnapshot().localRows[0].group, '')
  assert.deepEqual(f.ids(), ['acp:deleted', 'acp:legacy', 'acp:outside'])
})

test('search dispatch stays local, rejects stale actions, and respects archive-only mode', async t => {
  const f = await setup(t, 'flat', 'show', 'acp')
  const input = () => f.tree.root.findByType('input')
  const query = async value => act(async () => input().props.onChange({ target: { value } }))
  const result = () => f.tree.root.findAll(node => node.type === 'div' && node.props['data-acp-conversation'])[0]
  await act(async () => f.catalog.set({ items: [conversation('a', { title: 'Orchid', state: 'running' })] }))
  await query('Orchid')
  assert.equal(f.tree.root.findAll(node => node.type === 'div' && node.props.role === 'treeitem').length, 2)
  const stale = result().props.onClick
  await act(async () => f.catalog.set({ items: [] }))
  await act(async () => stale())
  assert.equal(input().props.value, 'Orchid')
  await act(async () => f.catalog.set({ items: [conversation('a', { title: 'Orchid' })] }))
  await act(async () => result().props.onClick())
  assert.equal(input().props.value, '')
  assert.deepEqual(f.localOpens, [['a', false]])
  assert.deepEqual(f.nativeOpens, [])
  assert.deepEqual(f.archiveOpens, [])
  f.stored.archivedFilter = 'only'
  await f.update()
  assert.equal(f.row('acp:a'), undefined)
  await query('Orchid')
  assert.equal(result(), undefined)
  assert.ok(f.accessChecks.every(id => !id.startsWith('acp:')))
})

test('completion keeps one native target under pin, archive, deletion, and origin constraints', async t => {
  const f = await setup(t, 'flat', 'default', 'acp')
  const takeover = targetId => act(async () => f.catalog.set({ items: [conversation('copy', { targetId })], currentId: 'copy' }))
  await takeover('live')
  assert.equal(f.row('acp:copy'), undefined)
  assert.equal(f.row('live').findAllByProps({ 'data-acp-destination': '' }).length, 1)
  assert.deepEqual(f.selected(), ['session:live'])
  await act(async () => f.row('live').props.onClick())
  assert.deepEqual(f.nativeOpens, ['live'])
  for (const hidden of ['a', 'child', 'side', 'blank']) {
    await takeover(hidden)
    assert.equal(f.row('acp:copy'), undefined)
    assert.equal(f.row(hidden), undefined)
  }
  await takeover('missing')
  assert.ok(f.row('acp:copy'))
  assert.equal(f.row('acp:copy').findAllByType('button').length, 0)
  await act(async () => f.row('acp:copy').props.onClick())
  assert.deepEqual(f.localOpens, [['copy', true]])
  assert.deepEqual(f.nativeOpens, ['live'])
})

test('a late catalog follows the winning registration without replacing the browser or introducing local ids in orders', async t => {
  const f = await setup(t, 'flat', 'default', 'watched')
  const winner = f.winner()
  f.stored.orderBy = 'manual'
  f.stored.sessionOrderByAccount = { __flat_session_order__: ['chat-2', 'live'] }
  f.catalog.set({ items: [conversation('watched', { state: 'running' }), conversation('moved', { targetId: 'watched' })] })
  let stop
  await act(async () => { stop = f.mount('acp'); await settle() })
  assert.equal(f.winner(), winner)
  assert.equal(f.catalog.size(), 1)
  assert.ok(f.row('acp:watched'))
  assert.deepEqual(f.ids().slice(0, 3), ['chat-2', 'live', 'acp:watched'])
  assert.equal(f.row('acp:moved'), undefined)
  assert.equal(f.row('watched'), undefined)
  const original = globalThis.document
  globalThis.document = new EventTarget()
  try {
    const drag = id => f.tree.root.find(node => node.props.node?.id === id && !!node.props.drag).props.drag
    await act(async () => drag('chat-2').start())
    await act(async () => drag('chat-0').drop('after'))
  } finally { globalThis.document = original }
  const [key, ids, orders] = f.writes.at(-1)
  assert.equal(key, '__flat_session_order__')
  assert.deepEqual(ids.slice(0, 3), ['live', 'chat-0', 'chat-2'])
  assert.ok(ids.includes('watched'), 'hidden native members retain their place')
  assert.ok(orders[key].includes('a'), 'native account still includes archives')
  assert.ok(f.writes.every(write => !JSON.stringify(write).includes('acp:')))
  await act(async () => { stop(); await settle() })
  assert.equal(f.catalog.size(), 0)
  assert.equal(f.row('acp:watched'), undefined)
  assert.equal(f.winner(), winner)
})

for (const mode of ['workspace', 'flat']) {
  test(`${mode}: a list update renders only the rows that look different`, async t => {
    let now = 300_100
    t.mock.method(Date, 'now', () => now)
    const f = await setup(t, mode, 'default', 'acp')
    const edit = (id, fields) => { f.sessions.byId = { ...f.sessions.byId, [id]: { ...f.sessions.byId[id], ...fields } } }
    // Each native row checks its access while rendering.
    const rendered = async (change = () => {}) => {
      f.accessChecks.length = 0
      change()
      await f.update()
      return [...new Set(f.accessChecks)].sort()
    }
    f.stored.groupExpansion = { parent: true, nested: true }
    edit('chat-4', { updatedAt: 30_000 })
    await act(async () => f.catalog.set({ items: [conversation('copy', { targetId: 'live' })] }))
    await f.update()
    assert.deepEqual(await rendered(), [], 'a new snapshot with the same content')
    assert.deepEqual(await rendered(() => edit('chat-1', { title: 'Renamed' })), ['chat-1'])
    assert.deepEqual(await rendered(() => edit('chat-2', { cwd: undefined })), ['chat-2'])
    assert.deepEqual(await rendered(() => f.statuses.set('chat-3', { running: true })), ['chat-3'])
    assert.deepEqual(await rendered(() => f.statuses.set('chat-3', { running: true, pendingInteraction: { kind: 'approval' } })), ['chat-3'])
    assert.deepEqual(await rendered(() => {
      edit('live', { retainedBy: {} })
      edit('chat-0', { retainedBy: { mainView: 1 } })
    }), ['chat-0', 'live'])
    assert.deepEqual(f.selected(), ['session:chat-0'])
    assert.deepEqual(await rendered(() => { now = 330_000 }), ['chat-4'], 'only this age reached another minute')
    assert.deepEqual(await rendered(() => edit('chat-2', { updatedAt: 1000 })), [])
    assert.ok(f.ids().indexOf('chat-2') < f.ids().indexOf('chat-0'), 'a row can move without rendering')
    assert.deepEqual(await rendered(() => { f.host.t = key => key }), f.ids().sort(), 'a new language')
  })

  test(`${mode}: a skipped source row still ends its drag at the latest marker in the latest order`, async t => {
    const f = await setup(t, mode)
    f.stored.groupExpansion = { parent: true, nested: true }
    await f.update()
    const drag = id => f.tree.root.find(node => node.props.node?.id === id && !!node.props.drag).props.drag
    const original = globalThis.document
    globalThis.document = new EventTarget()
    try {
      await act(async () => drag('chat-0').start())
      await act(async () => drag('chat-1').hover('before'))
      f.accessChecks.length = 0
      await act(async () => drag('chat-3').hover('after'))
      assert.deepEqual([...new Set(f.accessChecks)].sort(), ['chat-1', 'chat-3'], 'only the marker moved')
      const [parent, nested] = f.workspaces.items
      f.sessions.ids = [...f.sessions.ids, 'late']
      f.sessions.byId = { ...f.sessions.byId, late: { ...f.sessions.byId.stray, id: 'late', updatedAt: 0 } }
      f.workspaces.items = [parent, { ...nested, sessionIds: [...nested.sessionIds, 'late'] }]
      await f.update()
      await act(async () => drag('chat-0').end(false))
      assert.equal(f.writes.length, 1)
      await act(async () => drag('chat-0').start())
      await act(async () => drag('chat-2').hover('after'))
      await act(async () => drag('chat-0').end(true))
      assert.equal(f.writes.length, 1, 'another target took the session')
    } finally { globalThis.document = original }
    const [key, ids] = f.writes[0]
    assert.equal(key, mode === 'flat' ? '__flat_session_order__' : 'nested')
    assert.deepEqual(ids.filter(id => /^chat-[0-4]$/.test(id)), ['chat-1', 'chat-2', 'chat-3', 'chat-0', 'chat-4'])
    assert.ok(ids.includes('late'))
  })
}

test('the watched section that is current when a list drag ends decides whether the marker counts', async t => {
  const f = await setup(t, 'flat', 'default', 'watched')
  const calls = []
  const section = (name, fields, allowFallback) => ({
    ...fields, beginList: id => { calls.push([name, 'begin', id]) }, endList: id => { calls.push([name, 'end', id]); return allowFallback },
  })
  f.top.drag = section('first', { overTop: false }, true)
  await f.update()
  const drag = id => f.tree.root.find(node => node.props.node?.id === id && !!node.props.drag).props.drag
  const original = globalThis.document
  globalThis.document = new EventTarget()
  try {
    await act(async () => drag('chat-0').start())
    await act(async () => drag('chat-2').hover('after'))
    assert.match(f.row('chat-2').props.className, /dropAfter/)
    f.top.drag = section('second', { overTop: true }, false)
    await f.update()
    assert.doesNotMatch(f.row('chat-2').props.className, /dropAfter/)
    await act(async () => drag('chat-0').end(false))
  } finally { globalThis.document = original }
  assert.deepEqual(calls, [['first', 'begin', 'chat-0'], ['second', 'end', 'chat-0']])
  assert.deepEqual(f.writes, [])
})

test('a row archived while it is listed opens in the viewer from then on', async t => {
  const f = await setup(t, 'flat', 'show')
  await act(async () => f.row('chat-0').props.onClick())
  f.workspaces.archivedSessionIds = [...f.workspaces.archivedSessionIds, 'chat-0']
  await f.update()
  await act(async () => f.row('chat-0').props.onClick())
  await frame()
  assert.deepEqual(f.nativeOpens, ['chat-0'])
  assert.deepEqual(f.archiveOpens, ['chat-0'])
})

for (const order of ['catalog', 'native']) {
  test(`${order} first: completion swaps the local row for its real target without leaving an exit animation`, async t => {
    const f = await setup(t, 'flat', 'default', 'acp')
    const item = conversation('transition', { title: 'Same title' })
    const animated = () => f.tree.root.find(node => !!node.props.rowKeys)
    const bind = () => act(async () => f.catalog.set({ items: [{ ...item, targetId: 'real' }] }))
    const arrive = async () => {
      f.sessions.ids = [...f.sessions.ids, 'real']
      f.sessions.byId = { ...f.sessions.byId, real: { ...f.sessions.byId.live, id: 'real', title: item.title, retainedBy: {} } }
      await f.update()
    }
    await act(async () => f.catalog.set({ items: [item] }))
    assert.ok(f.row('acp:transition'))
    const initial = animated().props.resetKey
    if (order === 'catalog') {
      await bind()
      assert.ok(f.row('acp:transition'))
      assert.equal(f.row('real'), undefined)
      await arrive()
    } else {
      await arrive()
      assert.ok(f.row('acp:transition'), 'an unconfirmed target cannot claim an ACP entry with the same title')
      assert.ok(f.row('real'))
      assert.equal(f.row('real').findAllByProps({ 'data-acp-destination': '' }).length, 0)
      await bind()
    }
    assert.notEqual(animated().props.resetKey, initial)
    assert.equal(f.row('acp:transition'), undefined)
    assert.equal(f.row('real').findAllByProps({ 'data-acp-destination': '' }).length, 1)
  })
}

for (const mode of ['workspace', 'workspace-tree', 'flat']) {
  test(`${mode}: viewing an archive bypasses hidden archives and paging only for that row`, async t => {
    const f = await setup(t, mode)
    const scope = f.winner().inject().ordinaryListScope
    const initial = f.ids()
    assert.equal(f.row('a'), undefined)
    await f.view('a')
    assert.deepEqual(f.selected(), ['session:a'])
    assert.equal(f.ids().filter(id => id === 'a').length, 1)
    assert.ok(f.row('chat-62'), 'the target is past the automatic limit of 50')
    assert.equal(f.row('b'), undefined)
    assert.equal(f.row('stray'), undefined)
    assert.equal(f.row('a').props.draggable, false)
    assert.match(f.row('a').props.className, /archived/)
    assert.match(f.row('a').props.className, /selected/)
    assert.equal(f.row('a').props['aria-description'], 'Read archive')
    assert.deepEqual(f.archiveStatus('a'), ['Read archive'])
    assert.equal(scope.getSnapshot().viewingArchiveId, 'a')
    assert.equal(scope.getSnapshot().archiveFilter, 'default')
    if (mode === 'workspace-tree') assert.equal(f.item('workspace:parent').props['aria-expanded'], true)
    assert.deepEqual(f.scrolled, [['session:a', { block: 'nearest' }]])
    f.sessions.byId['chat-1'].running = true
    await f.update()
    await frame()
    assert.equal(f.scrolled.length, 1, 'status updates must not steal the scroll position')
    await f.view('b')
    assert.equal(f.row('a'), undefined)
    assert.deepEqual(f.selected(), ['session:b'])
    await f.view('stray')
    assert.deepEqual(f.selected(), ['session:stray'])
    assert.equal(f.row('b'), undefined)
    if (mode !== 'flat') assert.equal(f.item('workspace:').props['aria-expanded'], true)
    await f.view(null)
    assert.deepEqual(f.ids(), initial)
    assert.equal(scope.getSnapshot().viewingArchiveId, null)
    assert.deepEqual(f.scrolled.map(([key]) => key), ['session:a', 'session:b', 'session:stray'])
    assert.deepEqual(f.writes, [])
    assert.deepEqual(f.nativeOpens, [])
    assert.deepEqual(f.archiveOpens, [])
    assert.deepEqual(f.sessions.byId.live.retainedBy, { mainView: 1 })
  })
}

test('selection follows current filters and explicit folds without persisting the reveal or page size', async t => {
  const f = await setup(t, 'workspace-tree', 'show')
  await f.view('a')
  await act(async () => f.item('workspace:nested').props.onClick())
  assert.equal(f.row('a'), undefined)
  assert.deepEqual(f.writes, [['nested', false]])
  await f.view('b')
  assert.deepEqual(f.selected(), ['session:b'])
  f.stored.groupExpansion = { parent: true, nested: true }
  await f.view(null)
  assert.equal(f.ids().includes('chat-62'), false)
  assert.equal(f.row('b'), undefined)
  await f.view('a')
  f.stored.archivedFilter = 'only'
  await f.update()
  assert.deepEqual(f.ids(), ['a', 'b'])
  await f.view(null)
  assert.deepEqual(f.ids(), ['a', 'b'])
  assert.deepEqual(f.selected(), [])
  assert.deepEqual(f.writes, [['nested', false]])
})

test('empty, subsidiary, deleted, unarchived and stale ids never gain an archive exception', async t => {
  const f = await setup(t, 'flat')
  for (const id of ['side', 'child', 'blank', 'missing', 'live']) {
    await f.view(id)
    assert.equal(f.winner().inject().ordinaryListScope.getSnapshot().viewingArchiveId, null)
    assert.deepEqual(f.selected(), [])
  }
  await f.view('a')
  f.workspaces.archivedSessionIds = f.workspaces.archivedSessionIds.filter(id => id !== 'a')
  await f.update()
  assert.equal(f.row('a').props.draggable, true)
  assert.deepEqual(f.selected(), [])
  await f.view('b')
  f.sessions.byId = { ...f.sessions.byId }
  delete f.sessions.byId.b
  await f.update()
  assert.equal(f.row('b'), undefined)
  assert.equal(f.winner().inject().ordinaryListScope.getSnapshot().viewingArchiveId, null)
})

test('native click and keyboard gestures route through the optional viewer and respect row action boundaries', async t => {
  const f = await setup(t, 'flat', 'show', 'watched')
  assert.equal(f.row('watched'), undefined)
  assert.deepEqual(f.archiveStatus('a'), ['row.archived'])
  assert.equal(f.row('a').props['aria-description'], 'toast.archivedNotOpenable')
  f.row('a').props.onClick()
  assert.deepEqual(f.failed, ['toast'])
  let withdraw
  await act(async () => { withdraw = f.ctx.provide(SERVICE, f.viewer); await settle() })
  assert.equal(f.row('a').props['aria-description'], 'Read archive')
  await act(async () => f.row('a').props.onClick())
  const target = {}
  for (const key of ['Enter', ' ']) {
    await act(async () => f.row('b').props.onKeyDown({ key, target, currentTarget: target, preventDefault() {} }))
  }
  f.row('b').props.onKeyDown({ key: 'Enter', target: {}, currentTarget: target })
  const action = f.row('b').findByProps({ name: `dsh-session-list.watched.sidebar.workspaces.session.row.action` })
  let stopped = false
  action.parent.parent.props.onClick({ stopPropagation() { stopped = true } })
  assert.equal(stopped, true)
  assert.deepEqual(f.archiveOpens, ['a', 'b', 'b'])
  assert.deepEqual(f.nativeOpens, [])
  f.row('live').props.onClick()
  assert.deepEqual(f.nativeOpens, ['live'])
  assert.equal(f.viewing.size(), 1)
  await act(async () => { withdraw(); await settle() })
  assert.deepEqual(f.archiveStatus('a'), ['row.archived'])
  assert.equal(f.viewing.size(), 0)
  assert.deepEqual(f.selected(), [])
  assert.equal(f.winner().inject().ordinaryListScope.getSnapshot().viewingArchiveId, null)
  f.row('a').props.onClick()
  assert.deepEqual(f.failed, ['toast', 'toast'])
})

test('search stays open after refusal and closes only after an accepted archive request', async t => {
  const f = await setup(t, 'flat', 'only')
  const input = () => f.tree.root.findByType('input')
  const result = () => f.tree.root.findAll(node => node.type === 'div' && node.props.role === 'treeitem')[0]
  await act(async () => input().props.onChange({ target: { value: 'Orchid' } }))
  assert.equal(result().props['aria-description'], 'Read archive')
  const open = f.viewer.open
  for (const refuse of [() => false, () => { throw Error('unavailable') }]) {
    f.viewer.open = refuse
    await act(async () => result().props.onClick())
    assert.equal(input().props.value, 'Orchid')
  }
  assert.deepEqual(f.failed, ['toast', 'toast'])
  f.viewer.open = open
  await act(async () => result().props.onClick())
  await frame()
  assert.equal(input().props.value, '')
  assert.deepEqual(f.archiveOpens, ['a'])
  assert.deepEqual(f.nativeOpens, [])
  assert.deepEqual(f.selected(), ['session:a'])
  assert.deepEqual(f.scrolled, [['session:a', { block: 'nearest' }]])
})

test('only readable archives announce the view command, and Restore is a separate operation', async t => {
  const f = await setup(t, 'flat', 'only')
  await act(async () => f.denied.set(new Set(['a/session/events', 'b/session/follow'])))
  assert.equal(f.row('a').props['aria-description'], 'toast.archivedNotOpenable')
  assert.equal(f.row('b').props['aria-description'], 'toast.archivedNotOpenable')
  assert.deepEqual(f.archiveStatus('a'), ['row.archived'])
  assert.deepEqual(f.archiveStatus('b'), ['row.archived'])
  assert.deepEqual(f.archiveStatus('stray'), ['Read archive'])
  assert.equal(f.row('stray').props['aria-description'], 'Read archive')
  f.workspaces.phase = 'pending'
  await f.update()
  assert.deepEqual(f.archiveStatus('stray'), ['row.archived'])
  assert.equal(f.row('stray').props['aria-description'], 'toast.archivedNotOpenable')
  f.workspaces.phase = 'ready'
  await f.update()
  assert.equal(f.row('stray').props['aria-description'], 'Read archive')
  await act(async () => f.tree.root.findByType('input').props.onChange({ target: { value: 'Orchid' } }))
  const result = f.tree.root.findByProps({ role: 'treeitem' })
  assert.equal(result.props['aria-description'], 'toast.archivedNotOpenable')
  let stopped = false
  await act(async () => result.findByType('button').props.onClick({ stopPropagation() { stopped = true } }))
  assert.equal(stopped, true)
  assert.deepEqual(f.restores, ['a'])
  assert.deepEqual(f.archiveOpens, [])
  assert.deepEqual(f.nativeOpens, [])
})

test('external selection during search waits until the ordinary list is ready and respects manual order', async t => {
  const f = await setup(t, 'flat')
  const order = ['chat-0', 'b', 'live', 'a', 'chat-1']
  f.stored.orderBy = 'manual'
  f.stored.sessionOrderByAccount = { __flat_session_order__: order }
  await f.update()
  const input = () => f.tree.root.findByType('input')
  await act(async () => input().props.onChange({ target: { value: 'Orchid' } }))
  await f.view('a')
  assert.equal(input().props.value, 'Orchid')
  assert.equal(f.tree.root.findAllByProps({ role: 'treeitem' }).length, 0)
  f.workspaces.state = 'loading'
  await act(async () => input().props.onKeyDown({ key: 'Escape' }))
  await frame()
  assert.deepEqual(f.scrolled, [])
  f.workspaces.state = 'ready'
  await f.update()
  await frame()
  assert.deepEqual(f.scrolled, [['session:a', { block: 'nearest' }]])
  assert.deepEqual(f.ids().slice(0, 4), ['chat-0', 'live', 'a', 'chat-1'])
  await f.view(null)
  assert.deepEqual(f.selected(), ['session:live'])
  assert.deepEqual(f.ids().slice(0, 3), ['chat-0', 'live', 'chat-1'])
  assert.deepEqual(order, ['chat-0', 'b', 'live', 'a', 'chat-1'])
  assert.deepEqual(f.writes, [])
})

test('a switch or exit before the next frame cancels an obsolete scroll', async t => {
  const f = await setup(t, 'workspace-tree', 'show')
  await act(async () => f.viewing.set('a'))
  await act(async () => f.viewing.set('b'))
  await frame()
  assert.deepEqual(f.selected(), ['session:b'])
  assert.deepEqual(f.scrolled, [['session:b', { block: 'nearest' }]])
  await act(async () => f.viewing.set('a'))
  await act(async () => f.viewing.set(null))
  await frame()
  assert.equal(f.scrolled.length, 1)
  assert.deepEqual(f.writes, [])
  assert.equal(f.item('workspace:parent').props['aria-expanded'], false)
})

test('the winning scope publishes grouping, filters and selection without duplicate notifications', async t => {
  const f = await setup(t, 'flat')
  const scope = f.winner().inject().ordinaryListScope
  const seen = []
  const stop = scope.subscribe(() => seen.push(scope.getSnapshot()?.viewingArchiveId))
  await f.view('a')
  await f.view('a')
  await f.update()
  await f.view('b')
  await f.view(null)
  assert.deepEqual(seen, ['a', 'b', null])
  assert.equal(scope.getSnapshot().groupBy, 'flat')
  f.stored.groupBy = 'workspace-tree'
  await f.update()
  await f.update()
  assert.equal(scope.getSnapshot().groupBy, 'workspace-tree')
  assert.equal(seen.length, 4)
  f.stored.archivedFilter = 'show'
  await f.update()
  assert.equal(scope.getSnapshot().archiveFilter, 'show')
  assert.equal(seen.length, 5)
  stop()
})

test('switching providers repositions the same archive without a second open', async t => {
  const f = await setup(t, 'flat')
  const withdraw = f.ctx.provide(SERVICE, f.viewer)
  await act(async () => f.viewer.open('a'))
  await frame()
  const stop = f.mount('watched')
  await settle()
  await f.update()
  await frame()
  assert.equal(f.row('watched'), undefined)
  assert.deepEqual(f.selected(), ['session:a'])
  stop()
  await settle()
  await f.update()
  await frame()
  assert.ok(f.row('watched'))
  assert.deepEqual(f.selected(), ['session:a'])
  assert.equal(f.scrolled.length, 3)
  assert.equal(f.viewing.size(), 1)
  assert.deepEqual(f.archiveOpens, ['a'])
  withdraw()
})

test('search pagination, unavailable metadataOnly, error isolation, and archive-set re-search work without search.hasMore', async t => {
  const requests: Array<Record<string, unknown>> = []
  let mode: 'more' | 'unavailable' | 'error' = 'more'
  const f = await setup(t, 'flat', 'default', 'archive', async function* (req) {
    requests.push(req)
    if (mode === 'error') throw new Error('network down')
    if (mode === 'unavailable') {
      yield { type: 'done', available: false, complete: true, hasMore: false }
      return
    }
    yield {
      type: 'matches',
      items: req.expanded
        ? [{ sessionId: 'chat-1', field: 'prompt', snippet: 'page two hit', highlights: [{ start: 0, end: 4 }] }]
        : [{ sessionId: 'chat-0', field: 'prompt', snippet: 'page one hit', highlights: [{ start: 0, end: 4 }] }],
    }
    yield { type: 'done', available: true, complete: true, hasMore: !req.expanded }
  })
  const input = () => f.tree.root.findByType('input')
  const wait = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 300)) })
  const collectText = (node: unknown): string => {
    if (typeof node === 'string') return node
    if (Array.isArray(node)) return node.map(collectText).join('')
    if (node && typeof node === 'object' && 'children' in node) return collectText((node as { children: unknown }).children)
    return ''
  }
  const textOf = () => collectText(f.tree.toJSON())

  await act(async () => input().props.onChange({ target: { value: 'zzzz' } }))
  await wait()
  assert.equal(requests.length, 1)
  assert.equal(requests[0].archived, 'exclude')
  assert.match(textOf(), /page one hit/)
  assert.doesNotMatch(textOf(), /search\.hasMore/)
  const moreBtn = f.tree.root.find(node => node.type === 'button' && node.props['aria-label'] === 'search.more')
  assert.ok(moreBtn)

  await act(async () => moreBtn.props.onClick())
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })
  assert.equal(requests.length, 2)
  assert.equal(requests[1].expanded, true)
  assert.equal(requests[1].continuation, true)
  assert.deepEqual(requests[1].seen, ['chat-0'])
  assert.match(textOf(), /page two hit/)

  // Changing archivedSessionIds while archivedFilter !== 'show' re-runs Host search.
  f.workspaces.archivedSessionIds = [...f.workspaces.archivedSessionIds, 'chat-5']
  await f.update()
  await wait()
  assert.equal(requests.length, 3)

  // available: false shows search.metadataOnly, not search.noMatches.
  mode = 'unavailable'
  await act(async () => input().props.onChange({ target: { value: 'qqqq' } }))
  await wait()
  assert.match(textOf(), /search\.metadataOnly/)
  assert.doesNotMatch(textOf(), /search\.noMatches/)

  // Stream error never masquerades as search.noMatches.
  mode = 'error'
  await act(async () => input().props.onChange({ target: { value: 'xxxx' } }))
  await wait()
  assert.doesNotMatch(textOf(), /search\.noMatches/)
})
