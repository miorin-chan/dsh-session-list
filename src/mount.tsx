import { useMemo, useSyncExternalStore } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { StoredEntry } from '@deepseek-ai/dsh-client-ui-slots'
import type { WorkspaceBrowserInjected } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { createWorkspaceViewStore } from '@deepseek-ai/dsh-client-ui-workspace/src/client/stores.ts'
import { archiveSource } from './archive'
import type { ConversationCatalog, MountSessionList, SessionListOptions } from './contract'
import { createOrdinaryListScope } from './ordinary-list-scope'
import { mountRowSlots, rowChildren, rowRenderer, ROW_STYLES, type RowSlotProps } from './row-slots'
import { noSection } from './section'
import { WORKSPACE_VIEW_KEY } from './scope'
import { createHistorySearch } from './sidebar-search'
import { WorkspaceBrowser, type BrowserProps } from './WorkspaceBrowser'

const BROWSER = 'sidebar.workspaces'
// Keep both established slots. Earlier bundles withdraw on seeing a new negative priority.
const PRIORITY = { watched: -2, archive: -1, acp: -0.5 } as const satisfies Record<SessionListOptions['role'], number>
const roles = Object.keys(PRIORITY) as Role[]
type Role = keyof typeof PRIORITY

// @deepseek-ai/dsh-client-ui-workspace 0.4.0-rc.1, src/client/index.ts, browserInjected and viewStore.
const ACTIONS = [
  'settleWorkspaceAction', 'startSession', 'open', 'searchSessions', 'requestSessionRename', 'notifyArchivedNotOpenable',
  'deleteWorkspace', 'insertWorkspaceBefore', 'unarchiveSession', 'createWorkspace',
  'requestSearch', 'requestAddWorkspace', 'closeAddWorkspace', 'setDirectoryBusy',
] as const satisfies readonly (keyof WorkspaceBrowserInjected)[]
const HOOKS = [
  'workspaceActionRequest', 'contextMenuOpener', 'directoryFlow', 'hostInfo', 'workspaceShortcuts', 'shortcuts',
  'headerActionCount', 'searchRetryMs', 'searchRetryMaxMs',
] as const satisfies readonly (keyof WorkspaceBrowserInjected['hooks'])[]

export function workspaceBinding(entry: StoredEntry | undefined) {
  if (entry?.locale !== 'workspace' || (entry.options.priority ?? 0) !== 0
    || entry.children?.['sidebar.workspaces.directoryFlow']?.kind !== 'single') return
  const { store } = entry
  if (!store || typeof store !== 'object' || store.spec?.persist !== WORKSPACE_VIEW_KEY || typeof store.create !== 'function') return
  const injected = entry.inject?.() as Partial<WorkspaceBrowserInjected> | undefined
  if (!injected || typeof injected.searchResultLimit !== 'number' || !Number.isSafeInteger(injected.searchResultLimit)
    || injected.searchResultLimit < 1
    || ACTIONS.some(name => typeof injected[name] !== 'function')
    || HOOKS.some(name => {
      const hook = injected.hooks?.[name]
      return typeof hook?.getSnapshot !== 'function' || typeof hook.subscribe !== 'function'
    })) return
  return { store: store as ReturnType<typeof createWorkspaceViewStore>, injected: injected as WorkspaceBrowserInjected }
}

type ListProps = Omit<BrowserProps, 'renderSlot' | 'renderSectionSlot' | '__renders' | 'catalog'> & RowSlotProps & {
  role: Role
  styles: string
  catalog?: ConversationCatalog
  catalogSource: ReturnType<typeof catalogSource>
}

function SessionList({ role, styles, renderSlot, catalogSource, __renders, ...props }: ListProps) {
  const ordinary = useMemo(() => rowRenderer(role, renderSlot), [role, renderSlot])
  const top = useMemo(() => rowRenderer(role, renderSlot, 'watched'), [role, renderSlot])
  const catalog = useSyncExternalStore(catalogSource.subscribe, catalogSource.getSnapshot)
  return <>
    <style>{styles}</style>
    <WorkspaceBrowser key={role} {...props} catalog={catalog} renderSlot={ordinary} renderSectionSlot={top} />
  </>
}

/** Identify independently bundled providers by both their position and their own children. */
function isProvider(entry: StoredEntry, role: Role) {
  return entry.options.priority === PRIORITY[role]
    && Object.keys(rowChildren(role)).every(key => entry.children?.[key]?.kind === 'list')
}

/** The winning browser follows the ACP registration, even when its component is shadowed. */
function catalogSource(slots: Parameters<MountSessionList>[0]['slots'], own?: ConversationCatalog) {
  return {
    subscribe: (listener: () => void) => own ? () => {} : slots.subscribe(BROWSER, listener),
    getSnapshot(): ConversationCatalog | undefined {
      if (own) return own
      const entry = slots.entries(BROWSER).find(entry => isProvider(entry, 'acp'))
      const source = (entry?.inject?.() as { catalog?: ConversationCatalog } | undefined)?.catalog
      if (typeof source?.getSnapshot === 'function' && typeof source.subscribe === 'function'
        && typeof source.open === 'function' && typeof source.Menu === 'function') return source
    },
  }
}

/** Bind to the native entry even when the sibling shadows it. Never wrap the current winner. */
export const mountSessionList: MountSessionList = (ctx, options) => {
  const { slots } = ctx
  if (typeof slots?.entries !== 'function' || typeof slots.subscribe !== 'function'
    || typeof slots.entriesOfSlot !== 'function' || typeof slots.spec !== 'function') return () => {}
  const { role, searchTimedOut } = options
  const styles = options.styles + ROW_STYLES
  const archive = archiveSource(ctx, role === 'archive' ? options.viewer : undefined)
  const section = role === 'watched' ? options.section : noSection
  const catalog = role === 'acp' ? options.catalog : undefined
  const source = catalogSource(slots, catalog)
  const searchHistory = createHistorySearch(ctx)
  let mounted: { native: StoredEntry; dispose: () => void } | undefined
  let failed: StoredEntry | undefined
  let updating = false
  let stopped = false
  let warned = false
  function reconcile() {
    if (stopped || updating) return
    updating = true
    let native: StoredEntry | undefined
    try {
      const entries = slots.entries(BROWSER)
      native = entries.find(entry => (entry.options.priority ?? 0) === 0)
      const own = entries.find(entry => entry.options.priority === PRIORITY[role] && entry.component === SessionList)
      const conflict = entries.some(entry => entry !== own && (entry.options.priority ?? 0) < 0
        && !roles.some(other => other !== role && isProvider(entry, other)))
      if (!conflict && mounted && mounted.native === native && own) return
      mounted?.dispose()
      mounted = undefined
      if (!native || conflict) { failed = undefined; return }
      // Rolling a partial mount back also dirties the parent slot. Wait for a
      // new host binding instead of repeatedly registering the same broken one.
      if (native === failed) return
      failed = undefined
      const binding = workspaceBinding(native)
      if (!binding) {
        if (!warned) console.warn('[dsh-session-list] Incompatible workspace browser. Keeping the host list.')
        warned = true
        return
      }
      const ordinaryListScope = createOrdinaryListScope()
      const unmount = slots.register({
        name: BROWSER, priority: PRIORITY[role], children: rowChildren(role), locale: 'workspace', store: binding.store,
        inject: () => ({ ...binding.injected, role, styles, archive, section, catalog, catalogSource: source,
          ordinaryListScope, searchHistory, searchTimedOut }),
      }, SessionList)
      let stopRows: (() => void) | undefined
      let stopMenu: (() => void) | undefined
      const dispose = () => {
        ordinaryListScope.publish(undefined)
        stopMenu?.()
        stopRows?.()
        unmount()
      }
      try {
        stopRows = mountRowSlots(ctx, role)
        if (role === 'watched') stopMenu = options.mountMenu()
        mounted = { native, dispose }
      } catch (error) {
        dispose()
        throw error
      }
    } catch (error) {
      failed = native
      if (!warned) console.warn('[dsh-session-list] Could not bind the workspace browser.', error)
      warned = true
    } finally {
      updating = false
    }
  }
  const stop = slots.subscribe(BROWSER, reconcile)
  reconcile()
  return () => {
    if (stopped) return
    stopped = true
    stop()
    mounted?.dispose()
    archive.dispose()
  }
}
