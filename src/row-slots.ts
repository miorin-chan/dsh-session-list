import { createElement, type FunctionComponent } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { ChildrenDecl, PropsRenderSlots, SlotMap, StoredEntry } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionRowScheduleOwnerProps, WorkspaceBrowserProps } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionListOptions } from './contract'

// @deepseek-ai/dsh-client-ui-workspace 0.3.0-rc.4, src/client/index.ts (apply)
// and src/client/rows/Rows.tsx (SessionNodeItem, SessionHoverContent).
const LEADING = 'sidebar.session.row.leading'
const TRAILING = 'sidebar.session.row.trailing'
const HOVER = 'sidebar.session.row.hover'
const ACTION = 'sidebar.workspaces.session.row.action'
const SOURCES = [LEADING, TRAILING, HOVER, ACTION] as const
const WORKSPACE_LABEL = 'dsh-session-workspace-label.flat-workspace'

type Role = SessionListOptions['role']
type Source = typeof SOURCES[number]
type RowName<R extends Role = Role, K extends Source = Source> = `dsh-session-list.${R}.${K}`
type PrivateSlots = { [K in Source as RowName<Role, K>]: SlotMap[K] }

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap extends PrivateSlots {}
}

export type RowSlotProps<R extends Role = Role> = PropsRenderSlots<RowName<R>>

function rowName<R extends Role, K extends Source>(role: R, source: K): RowName<R, K> {
  return `dsh-session-list.${role}.${source}`
}

/** Each browser registration can render only the four children it declares. */
export function rowChildren<R extends Role>(role: R): Pick<ChildrenDecl, RowName<R>> {
  return {
    [rowName(role, LEADING)]: { kind: 'list', scope: 'root', inline: true },
    [rowName(role, TRAILING)]: { kind: 'list', scope: 'root', inline: true },
    [rowName(role, HOVER)]: { kind: 'list', scope: 'root' },
    [rowName(role, ACTION)]: { kind: 'list', scope: 'root' },
  } as Pick<ChildrenDecl, RowName<R>>
}

// Only the flat workspace label needs to distinguish the watched section. Keep
// its hooks in the original component, mounted only on ordinary rows.
function ordinaryOnly(Component: FunctionComponent<object>) {
  return function WorkspaceLabel({ dshWatchedRow, ...props }: { dshWatchedRow?: true }) {
    return dshWatchedRow ? null : createElement(Component, props)
  }
}

// StoredEntry erases the originating plugin's locale, store and injection types.
// Forward these together. The renderer binds hooks and guards each entry separately.
type RegisterRow = (
  options: Pick<StoredEntry, 'store' | 'inject' | 'locale' | 'registrant'> & {
    name: RowName
    id: string
    order: number | undefined
    label: StoredEntry['options']['label']
    priority: number | undefined
  },
  component: FunctionComponent<object>,
) => () => void

function mirrorEntry(slots: Context['slots'], source: Source, name: RowName, entry: StoredEntry) {
  const { component, children, store, inject, locale, registrant } = entry
  const { id, order, label, priority } = entry.options
  if (typeof id !== 'string' || !id.trim() || typeof component !== 'function'
    || (children && Object.keys(children).length > 0) || entry.select !== undefined || entry.options.key !== undefined
    || (order !== undefined && !Number.isFinite(order)) || (priority !== undefined && !Number.isFinite(priority))
    || (label !== undefined && typeof label !== 'string' && typeof label !== 'function')
    || (inject !== undefined && typeof inject !== 'function') || (locale !== undefined && typeof locale !== 'string')
    || (store !== undefined && typeof store !== 'function' && typeof store?.create !== 'function')) return

  const Component = component as FunctionComponent<object>
  const subtitle = id === WORKSPACE_LABEL && (source === TRAILING || source === HOVER)
  return (slots.register as RegisterRow)(
    { name, id, order, label, priority, store, inject, locale, registrant },
    subtitle ? ordinaryOnly(Component) : Component,
  )
}

function reconcile(
  slots: Context['slots'], source: Source, name: RowName, mounted: Map<StoredEntry, (() => void) | undefined>,
) {
  const spec = slots.spec(source)
  const current = new Set(spec?.kind === 'list' && spec.scope === 'root' && !spec.inject
    ? slots.entriesOfSlot(source) : [])
  for (const [entry, remove] of mounted) {
    if (current.has(entry)) continue
    remove?.()
    mounted.delete(entry)
  }

  let inserted: StoredEntry['options'] | undefined
  for (const entry of current) {
    if (mounted.has(entry)) {
      // SlotCore breaks exact ties by registration sequence. If an older entry
      // resurfaces, move only its tied successors, leaving crashed cells retired.
      const remove = mounted.get(entry)
      if (!remove || !inserted || (inserted.priority ?? 0) !== (entry.options.priority ?? 0)
        || (inserted.order ?? 0) !== (entry.options.order ?? 0)
        || !slots.entriesOfSlot(name).some(copy => copy.options.id === entry.options.id)) continue
      remove()
    }
    try {
      const remove = mirrorEntry(slots, source, name, entry)
      mounted.set(entry, remove)
      if (remove) inserted = entry.options
    } catch (error) {
      mounted.set(entry, undefined)
      console.warn(`Could not register a session row extension in ${name}`, error)
    }
  }
}

/** Follow the active registration of each source cell, independently of which browser is visible. */
export function mountRowSlots({ slots }: Context, role: Role): () => void {
  const cleanups: Array<() => void> = []
  let stopped = false
  function dispose() {
    if (stopped) return
    stopped = true
    for (const cleanup of cleanups) cleanup()
  }

  try {
    for (const source of SOURCES) {
      const name = rowName(role, source)
      const declaration = slots.spec(name)
      const mounted = new Map<StoredEntry, (() => void) | undefined>()
      const sync = () => {
        // A parent cascade can precede this subscription's disposal. Never write
        // into a later browser's declaration, even if it reuses the same name.
        if (stopped || !declaration || slots.spec(name) !== declaration) return
        reconcile(slots, source, name, mounted)
      }
      const unsubscribe = slots.subscribe(source, sync)
      cleanups.push(() => {
        unsubscribe()
        for (const remove of mounted.values()) remove?.()
        mounted.clear()
      })
      sync()
    }
  } catch (error) {
    dispose()
    throw error
  }
  return dispose
}

function isSource(name: string): name is Source {
  return SOURCES.some(source => source === name)
}

export function hasSession(owner: unknown): owner is SessionRowScheduleOwnerProps {
  return !!owner && typeof owner === 'object' && 'sessionId' in owner && typeof owner.sessionId === 'string'
}

export function rowRenderer(
  role: Role, renderSlot: RowSlotProps['renderSlot'], surface: 'ordinary' | 'watched' = 'ordinary',
): WorkspaceBrowserProps['renderSlot'] {
  return (name: string, owner: object, opts) => {
    if (!isSource(name) || !hasSession(owner)) return null
    if (name === ACTION && (!('displayTitle' in owner) || typeof owner.displayTitle !== 'string')) return null
    const watched = surface === 'watched' && (name === TRAILING || name === HOVER)
    const props = watched ? { ...owner, dshWatchedRow: true } : owner
    return renderSlot(rowName(role, name), props, opts)
  }
}

function outlets(source: Source) {
  return `:is([data-slot="${rowName('archive', source)}"], [data-slot="${rowName('watched', source)}"], [data-slot="${rowName('acp', source)}"])`
}

// The host's PinSessionRowButton and the bundled SessionNodeItem use different
// CSS module prefixes for Rows.module.css. Reconnect the hoverless Unpin rule.
const UNPIN = `${outlets(ACTION)} button[class*="_pinnedAction"]`
export const ROW_STYLES = `
  ${outlets(LEADING)}:has([data-session-schedule-mark]) [data-dsh-session-draft] {
    display: none;
  }
  @media (hover: none) {
    ${UNPIN} {
      --workspace-touch-action-display: inline-flex;
      order: -1;
    }
    [data-row-key^="session:"]:has(${UNPIN}) ${outlets(TRAILING)} ~ [role="img"] {
      display: none;
    }
  }
`
