import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { createRequire } from 'node:module'
import { setImmediate as settle } from 'node:timers/promises'
import { build } from 'esbuild'
import { createElement, useSyncExternalStore } from 'react'

const require = createRequire(import.meta.url)
const modules = new Map()
globalThis.window = { __ModuleLoader__: { load({ id, factory }) { modules.set(id, factory) } }, setTimeout, clearTimeout }
await import('@deepseek-ai/dsh-client-ui-slots/client')
const { SlotCore } = modules.get('@deepseek-ai/dsh-client-ui-slots')(require)
const { outputFiles } = await build({
  absWorkingDir: import.meta.dirname, entryPoints: ['../src/index.ts'], bundle: true, format: 'cjs',
  jsx: 'automatic', platform: 'browser', write: false, outdir: 'unused',
  external: ['react', '@deepseek-ai/dsh-client-ui-primitives'],
  alias: { '@deepseek-ai/dsh-client-ui-primitives/client': '@deepseek-ai/dsh-client-ui-primitives' },
})
const script = outputFiles.find(file => file.path.endsWith('.js'))!.text
const styles = outputFiles.find(file => file.path.endsWith('.css'))!.text
const passthrough = ({ children }) => children
const primitives = new Proxy({
  HoverCard: ({ anchor, content }) => createElement('hover-card', null, anchor, content),
  HoverCardGroup: passthrough, Tooltip: passthrough, AnimatedRows: passthrough,
  Menu: ({ anchor }) => anchor, MarqueeText: passthrough,
  relativeTime: (at, now) => ({ unit: 'minutes', n: Math.floor((now - at) / 60_000) }),
  useHoverMarquee: () => ({}), useRowDragPreview: () => ({}),
}, { get: (target, key) => target[key] ?? 'svg' })

function clientModule(name) {
  if (name === '@deepseek-ai/dsh-client-ui-primitives') return primitives
  if (name === 'react-dom') return { createPortal: () => assert.fail('no dialog should open in this fixture') }
  assert.ok(['react', 'react/jsx-runtime'].includes(name), `unexpected dependency ${name}`)
  return require(name)
}

export async function loadClient(name) {
  await import(`../../../plugins/${name}/client.js`)
  return modules.get(`@miorin/${name}`)(clientModule)
}

/** SlotCore resolves the entries. The renderer normally attaches these disposers to the plugin fiber. */
export async function enableClient({ ctx, slots }, client) {
  const effects = new Set<() => void>()
  slots.inject = (name, install) => {
    assert.ok(slots.spec(name), name)
    const dispose = install()
    const remove = () => { if (effects.delete(remove)) dispose?.() }
    effects.add(remove)
    return remove
  }
  const fiber = ctx.plugin(client)
  await fiber.settle()
  await settle()
  return async () => {
    for (const off of effects) off()
    await fiber.dispose()
    await settle()
  }
}

export async function enableSwitcher(f) {
  f.ctx.provide('remote', { $host: { isLoopback: false } })
  f.ctx.provide('shortcuts', { catalog: source([]), register: () => () => {} })
  const stop = await enableClient(f, await loadClient('dsh-workspace-switcher'))
  const actions = f.slots.entriesOfSlot('shell.overlay').map(entry => entry.inject?.()).find(value => value?.openArchivedSession)
  assert.ok(actions)
  return { actions, stop }
}

/** Two separate factories exercise the actual module boundary between the two clients. */
export function loadList() {
  const module = { exports: {} }
  Function('module', 'require', script)(module, clientModule)
  return module.exports
}

export function source(value) {
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    set(next) { value = next; for (const notify of [...listeners]) notify() },
    size: () => listeners.size,
  }
}

export const BROWSER = 'sidebar.workspaces'
export const SERVICE = 'miorinArchivedSessionViewer'
export const ACTION = 'sidebar.workspaces.session.row.action'
export { settle }
const single = { kind: 'single', scope: 'root' }
const list = { kind: 'list', scope: 'root' }
const empty = () => null
export function fixture() {
  const slots = new SlotCore()
  const keyed = { kind: 'keyed', scope: 'root' }
  const shell = slots.register({ name: 'root', children: {
    [BROWSER]: single, main: keyed, 'contextMenu.icon': keyed, 'plugins.bundle.config': keyed, 'shell.overlay': list,
    'conversation.input.overlay': list, 'conversation.session.header.actions': list,
    'conversation.session.header.utilities': list,
    'conversation.chat.user-actions': list, 'conversation.chat.assistant-actions': list,
    'conversation.chat.turnTail': list, 'conversation.hero.workspace': single,
  } }, empty)
  const ctx = new Context()
  ctx.provide('slots', slots)
  const nativeOpens: string[] = []
  const archiveOpens: string[] = []
  const failed: string[] = []
  const actions = Object.fromEntries([
    'settleWorkspaceAction', 'startSession', 'open', 'searchSessions', 'requestSessionRename', 'notifyArchivedNotOpenable',
    'deleteWorkspace', 'insertWorkspaceBefore', 'unarchiveSession', 'createWorkspace',
    'requestSearch', 'requestAddWorkspace', 'closeAddWorkspace', 'setDirectoryBusy',
  ].map(name => [name, empty]))
  actions.open = id => { nativeOpens.push(id) }
  actions.notifyArchivedNotOpenable = () => { failed.push('toast') }
  actions.searchSessions = async function* () {
    yield { type: 'done', available: true, complete: true, hasMore: false }
  }
  const hooks = Object.fromEntries([
    'workspaceActionRequest', 'contextMenuOpener', 'directoryFlow', 'hostInfo', 'workspaceShortcuts', 'shortcuts',
    'headerActionCount', 'searchRetryMs', 'searchRetryMaxMs',
  ].map(name => [name, source(null)]))
  const store = { spec: { persist: 'dsh.workspace.view.v5' }, create() {} }
  const host = (patch = {}) => slots.register({
    name: BROWSER, locale: 'workspace', store,
    children: {
      'sidebar.workspaces.directoryFlow': single, [ACTION]: list, 'sidebar.session.row.hover': list,
      'sidebar.session.row.leading': { ...list, inline: true }, 'sidebar.session.row.trailing': { ...list, inline: true },
    },
    inject: () => ({ ...actions, hooks, searchResultLimit: 20 }), ...patch,
  }, empty)
  let menus = 0
  const viewing = source(null)
  const viewer = {
    viewing, viewLabel: () => 'Read archive',
    open(id) { archiveOpens.push(id); viewing.set(id); return true },
  }
  const top = { excluded: new Set(['watched']), includes: id => id === 'watched' }
  const localOpens: unknown[] = []
  const catalog = {
    ...source({ items: [] }),
    open(id, original) {
      const item = catalog.getSnapshot().items.find(item => item.id === id)
      if (!item || !!item.targetId !== original) return false
      localOpens.push([id, original])
      catalog.set({ ...catalog.getSnapshot(), currentId: id })
      return true
    },
    Menu: ({ id, close }) => createElement('local-menu', { id, close }),
  }
  function mount(role) {
    const library = loadList()
    return library.mountSessionList(ctx, {
      role, styles, searchTimedOut: () => 'Timeout',
      ...(role === 'archive' ? { viewer } : role === 'acp' ? { catalog } : {
        section: { useSection: () => top },
        mountMenu() { menus++; return () => { menus-- } },
      }),
    })
  }
  return {
    slots, ctx, host, store, hooks, mount, shell, viewing, viewer, top, actions, nativeOpens, archiveOpens, failed, catalog, localOpens,
    winner: () => slots.entriesOfSlot(BROWSER)[0], menus: () => menus,
  }
}

export function browserProps(f, groupBy = 'workspace-tree', filter = 'default') {
  const ordinary = Array.from({ length: 63 }, (_, index) => `chat-${index}`)
  const members = [...ordinary, 'a', 'b', 'watched', 'side', 'child', 'blank']
  const ids = ['live', ...members, 'stray']
  const byId = Object.fromEntries(ids.map((id, index) => [id, {
    id, title: id === 'a' ? 'Orchid' : `Chat ${id}`, cwd: '/work/child', updatedAt: ids.length - index,
    retainedBy: id === 'live' ? { mainView: 1 } : {}, running: false, blank: id === 'blank',
    origin: id === 'side' ? 'side' : id === 'child' ? 'subagent' : 'session',
  }]))
  const sessions = { ids, byId, phase: 'ready', projectionsBySession: {} }
  const workspaces = {
    items: [
      { workspaceId: 'parent', title: 'Parent', path: '/work', sessionIds: ['live'] },
      { workspaceId: 'nested', title: 'Nested', path: '/work/child', sessionIds: members },
    ],
    phase: 'ready', state: 'ready', archivedSessionIds: ['a', 'b', 'stray', 'side', 'child', 'blank'], pinnedSessionIds: ['a'],
    deletingSessionIds: [], capabilities: { sessionDelete: false },
  }
  const stored = {
    groupBy, orderBy: 'updated', archivedFilter: filter,
    groupExpansion: { parent: false, nested: false, '': false }, sessionOrderByAccount: {},
  }
  const writes: unknown[] = []
  const restores: string[] = []
  const statuses = new Map()
  const accessChecks: string[] = []
  const denied = source(new Set<string>())
  let snapshot = sessions
  // The host binds these once. Updates reach a mounted row through its own subscriptions or through changed props.
  const host = {
    wide: true, useHostInfo: select => select({}), useHeaderActionCount: select => select(0),
    useSearchRetryMs: select => select(undefined), useSearchRetryMaxMs: select => select(undefined),
    useShortcuts: select => select([]),
    useWorkspaceShortcuts: select => select({ searchRequest: 0, addRequested: false }),
    useWorkspaces: select => select(workspaces), usePanelInfo: select => select({ activePanelId: f.viewing.getSnapshot() && 'archive' }),
    useSessions: select => select(snapshot), useDirectoryFlow: select => select(false), useStore: select => select(stored),
    useContextMenu: () => ({ getTriggerProps: (_target, props) => props }), useContextMenuOpener: select => select(null),
    useSessionAccess(id, action) {
      accessChecks.push(id)
      return !useSyncExternalStore(denied.subscribe, denied.getSnapshot).has(`${id}/${action}`)
    },
    useWorkspaceAccess: () => true, useSessionStatus: select => select(statuses),
    useSectionScroller: () => ({}), useWorkspaceActionRequest: select => select(null),
    actions: {
      retainAccountKeys() {}, setGroupExpanded(key, expanded) { writes.push([key, expanded]); stored.groupExpansion[key] = expanded },
      setArchivedFilter: value => writes.push(value), syncSessionOrders: value => writes.push(value),
      setSessionOrder: (...args) => writes.push(args),
    },
    unarchiveSession: async id => { restores.push(id) },
    renderSlot: (name, owner) => createElement('extension', { name, id: owner.sessionId }),
    renderFactorySlot: () => null, t: key => key,
  }
  const render = () => {
    const winner = f.winner()
    const { hooks, ...injected } = winner.inject()
    // The host publishes a fresh outer snapshot on a list update, stable across hook reads.
    snapshot = { ...sessions }
    return createElement(winner.component, { ...injected, ...host })
  }
  return { render, host, stored, workspaces, sessions, writes, restores, statuses, ordinary, denied, accessChecks }
}
