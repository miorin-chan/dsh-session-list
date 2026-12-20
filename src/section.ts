import type { HTMLAttributes, ReactNode, RefObject } from 'react'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { WorkspaceBrowserProps } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionRowState } from '@deepseek-ai/dsh-client-ui-workspace/src/client/tree.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** A fixed hook per provider. A provider change mounts a new component, never a different hook in place. */
export type SectionInput = Pick<WorkspaceBrowserProps,
  'useSessions' | 'useSessionStatus' | 'useSessionAccess' | 'useContextMenuOpener' | 'useContextMenu'
  | 'renderSlot' | 'renderFactorySlot' | 'requestSessionRename' | 'open' | 't'
> & {
  enabled: boolean
  list: SessionListState
  rowState: SessionRowState
  currentId: SessionId | undefined
  workspaces: readonly WorkspaceView[]
  home: string | undefined
  browserRef: RefObject<HTMLDivElement | null>
  searchRoot: RefObject<HTMLDivElement | null>
  wsPlusRef: RefObject<HTMLButtonElement | null>
}

export interface SectionState {
  content?: ReactNode
  returnTarget?: ReactNode
  listProps?: Pick<HTMLAttributes<HTMLDivElement>, 'className' | 'onDropCapture' | 'onDragOverCapture' | 'onDragLeave'>
  excluded: ReadonlySet<SessionId>
  /** Search replaces the whole list, so its destination may be in the currently unmounted section. */
  includes(id: SessionId): boolean
  drag?: {
    overTop: boolean
    beginList(id: SessionId, cancel: () => void): void
    endList(id: SessionId): boolean
  }
}

export interface ListSection {
  useSection(input: SectionInput): SectionState
}

const empty: SectionState = { excluded: new Set(), includes: () => false }
export const noSection: ListSection = { useSection: () => empty }
