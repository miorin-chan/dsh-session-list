/** The two sections cycle in the same order, but keep separate default and live views. */
export const NEXT_LIST_VIEW = { all: 'collapsed', collapsed: 'attention', attention: 'all' } as const
export type ListView = keyof typeof NEXT_LIST_VIEW

export function isListView(value: unknown): value is ListView {
  return typeof value === 'string' && Object.hasOwn(NEXT_LIST_VIEW, value)
}

/** The Atlas settings page can configure these flags without loading either client. */
export const LIST_PREFERENCE_KEYS = {
  hide: 'dsh.session-list-toggle.hide-list.v1',
  countSearch: 'dsh.collapsed-sidebar-status.use-switcher.v1',
} as const

export type ListFlagKey = (typeof LIST_PREFERENCE_KEYS)[keyof typeof LIST_PREFERENCE_KEYS]
type FlagStorage = Pick<Storage, 'getItem' | 'setItem'>

export function readListFlag(storage: Pick<Storage, 'getItem'> | undefined, key: ListFlagKey): boolean {
  try { return storage?.getItem(key) === 'true' } catch { return false }
}

/** Preserve the caller's storage object for same-window StorageEvents. */
export function writeListFlag<T extends FlagStorage>(
  storage: T | undefined, key: ListFlagKey, enabled: boolean,
  notify?: (event: { key: ListFlagKey; oldValue: string | null; newValue: string; storageArea: T }) => void,
): boolean {
  if (!storage) return false
  try {
    const newValue = String(enabled)
    const oldValue = notify ? storage.getItem(key) : null
    if (oldValue === newValue) return true
    storage.setItem(key, newValue)
    if (notify) notify({ key, oldValue, newValue, storageArea: storage })
    return true
  } catch {
    return false
  }
}
