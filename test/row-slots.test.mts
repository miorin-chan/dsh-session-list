import assert from 'node:assert/strict'
import test from 'node:test'
import { build, transform } from 'esbuild'
import { isValidElement, type ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { StoredEntry } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionRowOwnerProps } from '@deepseek-ai/dsh-client-ui-workspace/client'
import { mountRowSlots, rowChildren, rowRenderer, ROW_STYLES } from '../src/row-slots.ts'

// @deepseek-ai/dsh-client-ui-slots 0.3.0-rc.4, src/client/index.ts, SlotCore.
// The published /client entry is a browser bundle. Load only the pure core in Node.
const { outputFiles } = await build({
  absWorkingDir: import.meta.dirname, entryPoints: ['@deepseek-ai/dsh-client-ui-slots/src/client/index.ts'],
  bundle: true, format: 'esm', platform: 'node', write: false,
})
const { SlotCore } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`)

type Role = 'archive' | 'watched'
const BROWSER = 'sidebar.workspaces'
const LEADING = 'sidebar.session.row.leading'
const TRAILING = 'sidebar.session.row.trailing'
const HOVER = 'sidebar.session.row.hover'
const ACTION = 'sidebar.workspaces.session.row.action'
const LABEL = 'dsh-session-workspace-label.flat-workspace'
const FORGE = 'forge-panel.row'
const ROW = { sessionId: 's1', displayTitle: 'My session' } as SessionRowOwnerProps
const empty = () => null
const native = {
  [LEADING]: { kind: 'list', scope: 'root', inline: true },
  [TRAILING]: { kind: 'list', scope: 'root', inline: true },
  [HOVER]: { kind: 'list', scope: 'root' },
  [ACTION]: { kind: 'list', scope: 'root' },
}

function fixture() {
  const slots = new SlotCore()
  slots.register({ name: 'root', children: { [BROWSER]: { kind: 'single', scope: 'root' } } }, empty)
  const listeners = new Set<() => void>()
  const ctx = { slots: {
    register: slots.register.bind(slots), entriesOfSlot: slots.entriesOfSlot.bind(slots), spec: slots.spec.bind(slots),
    subscribe(name: string, fn: () => void) {
      listeners.add(fn)
      const unsubscribe = slots.subscribe(name, fn)
      return () => { listeners.delete(fn); unsubscribe() }
    },
  } } as unknown as Context
  const host = () => slots.register({ name: BROWSER, children: native }, empty)
  const declare = (role: Role) => slots.register({
    name: BROWSER, priority: role === 'archive' ? -1 : -2, children: rowChildren(role),
  }, empty)
  const mount = (role: Role) => {
    const remove = declare(role)
    const stop = mountRowSlots(ctx, role)
    return { remove, stop }
  }
  const active = (name: string): StoredEntry[] => slots.entriesOfSlot(name)
  const ids = (name: string) => active(name).map(entry => entry.options.id)
  return { slots, ctx, listeners, host, declare, mount, active, ids }
}

function target(role: Role, name: string) {
  return `dsh-session-list.${role}.${name}`
}

for (const first of ['archive', 'watched'] as const) {
  test(`${first} first: two independent browsers retain the host's row contracts and active entries`, async () => {
    const { slots, host, mount, active, ids, listeners } = fixture()
    host()
    const store = { create: () => assert.fail('the bridge must not create store instances') }
    const inject = () => assert.fail('the renderer alone binds injected selectors')
    const component = () => assert.fail('the bridge must not render the native entry itself')
    const label = () => 'archive'
    slots.register({ name: LEADING, id: 'dsh-session-draft', order: 20 }, component)
    slots.register({ name: LEADING, id: 'schedule-mark', order: 10, locale: 'schedule.catalog', inject }, component)
    slots.register({ name: TRAILING, id: FORGE, order: 10, store }, component)
    slots.register({ name: HOVER, id: 'schedule-tasks', order: 10, inject }, component)
    slots.register({ name: HOVER, id: FORGE, order: 20 }, component)
    slots.register({ name: ACTION, id: 'pin', order: 200 }, component)
    slots.register({ name: ACTION, id: 'archive', order: 100, label, store, inject, locale: 'workspace' }, component)
    slots.register({ name: ACTION, id: 'dsh-archived-session-viewer', order: 50 }, component)
    const hostArchive = active(ACTION)[1]
    const second = first === 'archive' ? 'watched' : 'archive'
    const a = mount(first)
    const b = mount(second)
    await Promise.resolve()
    assert.equal(listeners.size, 8)
    for (const role of [first, second] as const) {
      assert.equal(Object.keys(rowChildren(role)).length, 4)
      for (const [source, spec] of Object.entries(native)) {
        const name = target(role, source)
        assert.deepEqual(slots.spec(name), spec)
        assert.deepEqual(slots.entries(name), active(source))
        for (const item of active(name)) assert.equal(item.component, component)
      }
      const copy = active(target(role, ACTION))[1]
      assert.notEqual(copy, hostArchive)
      assert.equal(copy.store, store)
      assert.equal(copy.inject, inject)
      assert.equal(copy.options.label, label)
      assert.deepEqual(ids(target(role, ACTION)), ['dsh-archived-session-viewer', 'archive', 'pin'])
    }
    a.stop()
    a.stop()
    assert.deepEqual(ids(target(first, ACTION)), [])
    a.remove()
    assert.equal(listeners.size, 4)
    assert.deepEqual(ids(target(second, ACTION)), ids(ACTION))
    b.remove()
    b.stop()
    assert.equal(listeners.size, 0)
    assert.equal(active(ACTION)[1], hostArchive)
    assert.equal(slots.spec(ACTION), native[ACTION])
  })
}

test('only the flat workspace label is suppressed on watched rows, including the hover card', () => {
  const { slots, host, mount, active } = fixture()
  host()
  const store = { create: () => assert.fail('unexpected eager access') }
  const forge = () => null
  const label = () => null
  for (const name of [TRAILING, HOVER]) {
    slots.register({ name, id: LABEL, store, locale: 'workspace' }, label)
    slots.register({ name, id: FORGE, order: 20 }, forge)
  }
  const browser = mount('watched')
  const calls: string[] = []
  const dispatch = (name: string, owner: object, opts?: { only?: string }) => {
    calls.push(name)
    if (name === target('watched', ACTION)) {
      assert.equal(owner, ROW)
      assert.equal(opts?.only, 'pin')
      return 'pin'
    }
    const [subtitle, other] = active(name)
    assert.equal(subtitle.store, store)
    assert.equal(subtitle.locale, 'workspace')
    assert.equal(other.component, forge)
    assert.equal(opts?.only, undefined)
    return (subtitle.component as (props: object) => ReactNode)({ ...owner, useStore: empty })
  }
  const ordinary = rowRenderer('watched', dispatch)
  const watched = rowRenderer('watched', dispatch, 'watched')
  for (const name of [TRAILING, HOVER] as const) {
    const element = ordinary(name, ROW)
    assert.ok(isValidElement<typeof ROW & { useStore: typeof empty }>(element))
    assert.equal(element.type, label)
    assert.equal(element.props.useStore, empty)
    assert.equal(element.props.sessionId, ROW.sessionId)
    assert.equal(watched(name, ROW), null)
    assert.equal(active(name)[0].component, label)
  }
  assert.equal(watched(ACTION, ROW, { only: 'pin' }), 'pin')
  assert.equal(ordinary('sidebar.workspaces.directoryFlow', {} as never), null)
  assert.equal(ordinary(ACTION, { sessionId: ROW.sessionId } as never), null)
  assert.equal(ordinary(LEADING, {} as never), null)
  assert.equal(ordinary(LEADING, null as never), null)
  assert.deepEqual(calls, [TRAILING, TRAILING, HOVER, HOVER, ACTION].map(name => target('watched', name)))
  browser.stop()
  browser.remove()
})

test('late declaration, shadowing, HMR and source teardown update only changed winners', async () => {
  const { slots, host, mount, active, ids } = fixture()
  const browser = mount('archive')
  const name = target('archive', ACTION)
  assert.deepEqual(active(name), [])
  const removeHost = host()
  const base = slots.register({ name: ACTION, id: 'pin', order: 200 }, empty)
  slots.register({ name: ACTION, id: 'archive', order: 100 }, empty)
  await Promise.resolve()
  const [archive, pin] = active(name)
  const version = slots.getVersion(name)
  slots.register({ name: ACTION, id: 'pin', priority: 4 }, empty)
  await Promise.resolve()
  assert.equal(slots.getVersion(name), version)
  assert.equal(active(name)[1], pin)
  const override = () => 'override'
  const removeOverride = slots.register({ name: ACTION, id: 'pin', priority: -1, order: 30 }, override)
  await Promise.resolve()
  assert.equal(active(name)[0].component, override)
  assert.deepEqual(active(name)[0].options, { id: 'pin', priority: -1, order: 30 })
  assert.equal(slots.entries(name).length, 2)
  removeOverride()
  await Promise.resolve()
  assert.equal(active(name)[0], archive)
  assert.equal(active(name)[1].component, empty)
  const before = active(name)[1]
  base()
  slots.register({ name: ACTION, id: 'pin', order: 200 }, empty)
  await Promise.resolve()
  assert.notEqual(active(name)[1], before)
  assert.equal(active(name)[0], archive)
  removeHost()
  await Promise.resolve()
  assert.deepEqual(ids(name), [])
  host()
  slots.register({ name: ACTION, id: 'pin' }, override)
  await Promise.resolve()
  assert.deepEqual(ids(name), ['pin'])
  browser.stop()
  browser.remove()
})

test('returning to an earlier winner restores registration order among tied entries', async () => {
  const { slots, host, mount, active, ids } = fixture()
  host()
  slots.register({ name: HOVER, id: 'first' }, empty)
  slots.register({ name: HOVER, id: 'second', order: 0 }, empty)
  slots.register({ name: HOVER, id: 'crashed' }, empty)
  slots.register({ name: HOVER, id: 'third', order: 10 }, empty)
  const browser = mount('archive')
  const name = target('archive', HOVER)
  const third = active(name)[3]
  slots.reportEntryError(name, active(name)[2], new Error('failed'), { abdicate: true })
  const unshadow = slots.register({ name: HOVER, id: 'first', priority: -1 }, empty)
  await Promise.resolve()
  unshadow()
  await Promise.resolve()
  assert.deepEqual(ids(name), ['first', 'second', 'third'])
  assert.deepEqual(ids(HOVER), ['first', 'second', 'crashed', 'third'])
  assert.equal(active(name)[2], third)
  browser.stop()
  browser.remove()
})

test('invalid or dependent entries and registration conflicts stay isolated from working siblings', async t => {
  const { slots, ctx, host, declare, ids } = fixture()
  host()
  const remove = declare('watched')
  const name = target('watched', LEADING)
  const warnings = t.mock.method(console, 'warn', () => {})
  slots.register({ name, id: 'occupied' }, empty)
  slots.register({ name: LEADING, id: 'occupied' }, empty)
  slots.register({ name: LEADING, id: 'children', children: { own: { kind: 'single', scope: 'root' } } }, empty)
  slots.register({ name: LEADING, id: 'bad-component' }, {})
  slots.register({ name: LEADING, id: 'bad-order', order: NaN }, empty)
  slots.register({ name: LEADING, id: 'bad-inject', inject: true }, empty)
  slots.register({ name: LEADING, id: 'bad-store', store: {} }, empty)
  slots.register({ name: LEADING, id: 'bad-label', label: 1 }, empty)
  slots.register({ name: LEADING, id: ' ' }, empty)
  slots.register({ name: LEADING, id: 'schedule-mark' }, empty)
  const stop = mountRowSlots(ctx, 'watched')
  slots.register({ name: LEADING, id: 'dsh-session-draft', order: 20 }, empty)
  await Promise.resolve()
  assert.deepEqual(ids(name), ['occupied', 'schedule-mark', 'dsh-session-draft'])
  assert.equal(warnings.mock.callCount(), 1)
  assert.match(String(warnings.mock.calls[0].arguments[1]), /already has an entry with id "occupied"/)
  stop()
  assert.deepEqual(ids(name), ['occupied'])
  assert.ok(slots.spec('own'))
  remove()
})

test('incompatible source declarations cannot supply entries to the root lists', () => {
  const { slots, mount, ids } = fixture()
  slots.register({ name: BROWSER, children: {
    [LEADING]: { kind: 'list', scope: 'session' },
    [HOVER]: { kind: 'list', scope: 'root', inject: { hooks: {} } },
    [TRAILING]: { kind: 'single', scope: 'root' },
    [ACTION]: native[ACTION],
  } }, empty)
  for (const name of Object.keys(native)) slots.register({ name, id: 'row' }, empty)
  const browser = mount('watched')
  for (const source of [LEADING, TRAILING, HOVER]) assert.deepEqual(ids(target('watched', source)), [])
  assert.deepEqual(ids(target('watched', ACTION)), ['row'])
  browser.stop()
  browser.remove()
})

test('setup failure rolls back existing subscriptions and only the bridge registrations', () => {
  const { slots, ctx, host, declare, listeners, ids } = fixture()
  host()
  slots.register({ name: LEADING, id: 'draft' }, empty)
  const remove = declare('watched')
  const subscribe = ctx.slots.subscribe
  ctx.slots.subscribe = (name, fn) => {
    if (name === HOVER) throw new Error('subscription unavailable')
    return subscribe(name, fn)
  }
  assert.throws(() => mountRowSlots(ctx, 'watched'), /subscription unavailable/)
  assert.equal(listeners.size, 0)
  assert.deepEqual(ids(target('watched', LEADING)), [])
  assert.deepEqual(ids(LEADING), ['draft'])
  remove()
})

test('a renderer error retires only the crashing mirror and a new source winner restores it', async () => {
  const { slots, host, mount, active, ids } = fixture()
  host()
  slots.register({ name: ACTION, id: 'pin' }, empty)
  slots.register({ name: ACTION, id: 'pin', priority: 1 }, () => 'backup')
  slots.register({ name: ACTION, id: 'archive', order: 10 }, empty)
  const archive = mount('archive')
  const watched = mount('watched')
  const name = target('archive', ACTION)
  const error = new Error('row extension failed')
  slots.reportEntryError(name, active(name)[0], error, { abdicate: true })
  slots.register({ name: ACTION, id: 'view', order: 20 }, empty)
  await Promise.resolve()
  assert.deepEqual(ids(name), ['archive', 'view'])
  assert.deepEqual(ids(ACTION), ['pin', 'archive', 'view'])
  assert.deepEqual(ids(target('watched', ACTION)), ids(ACTION))
  slots.reportEntryError(ACTION, active(ACTION)[0], error, { abdicate: true })
  await Promise.resolve()
  assert.deepEqual(active(name), active(ACTION))
  assert.deepEqual(active(target('watched', ACTION)), active(ACTION))
  watched.stop()
  watched.remove()
  archive.stop()
  archive.remove()
})

test('stale subscriptions and disposers cannot populate or remove a successor declaration', async () => {
  const { slots, ctx, host, mount, declare, ids, listeners } = fixture()
  host()
  const name = target('archive', LEADING)
  slots.register({ name: LEADING, id: 'schedule-mark' }, empty)
  const first = mount('archive')
  first.remove()
  const remove = declare('archive')
  slots.register({ name: LEADING, id: 'draft' }, empty)
  await Promise.resolve()
  assert.deepEqual(ids(name), [])
  const stop = mountRowSlots(ctx, 'archive')
  first.stop()
  assert.deepEqual(ids(name), ['schedule-mark', 'draft'])
  slots.register({ name: LEADING, id: 'late' }, empty)
  stop()
  await Promise.resolve()
  assert.equal(listeners.size, 0)
  assert.deepEqual(ids(name), [])
  remove()
})

test('private styles give the schedule mark precedence and preserve touch Unpin', async () => {
  const result = await transform(ROW_STYLES, { loader: 'css' })
  assert.deepEqual(result.warnings, [])
  for (const role of ['archive', 'watched'] as const) {
    for (const name of [LEADING, TRAILING, ACTION]) {
      assert.ok(ROW_STYLES.includes(`[data-slot="${target(role, name)}"]`))
      assert.ok(!ROW_STYLES.includes(`[data-slot="${name}"]`))
    }
  }
  assert.match(ROW_STYLES, /:has\(\[data-session-schedule-mark\]\) \[data-dsh-session-draft\]\s*\{\s*display: none/)
  assert.match(ROW_STYLES, /@media \(hover: none\)[\s\S]*_pinnedAction[\s\S]*--workspace-touch-action-display: inline-flex/)
})
