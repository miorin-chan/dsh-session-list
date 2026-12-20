import type { Context } from '@deepseek-ai/cordis'
import type { ComponentType } from 'react'
import type { ArchiveViewer } from './archive-service'
import type { ListSection } from './section'
export type { OrdinaryListScope } from './scope'

/** Local conversation metadata. A native target is published only after the owner confirms takeover. */
export interface ConversationItem {
  id: string
  title: string
  workspaceId?: string
  cwd: string
  updatedAt: number
  label: string
  description: string
  state: 'idle' | 'running' | 'approval' | 'error' | 'disconnected'
  draft?: boolean
  targetId?: string
}

export interface ConversationMenuProps {
  id: string
  anchor: HTMLButtonElement
  x: number
  y: number
  close(): void
  focusHeading(): void
}

export interface ConversationSnapshot {
  items: readonly ConversationItem[]
  /** Selected only while the conversation surface is actually displayed. */
  currentId?: string
}

export interface ConversationCatalog {
  getSnapshot(): ConversationSnapshot
  subscribe(listener: () => void): () => void
  /** Dispatch to the original owner. A declined click never falls through to a native command. */
  open(id: string, original: boolean): boolean
  Menu: ComponentType<ConversationMenuProps>
}

export type SessionListOptions = {
  styles: string
  searchTimedOut: () => string
} & (
  | { role: 'watched'; section: ListSection; mountMenu: () => () => void }
  | { role: 'archive'; viewer: ArchiveViewer }
  | { role: 'acp'; catalog: ConversationCatalog }
)
export type MountSessionList = (ctx: Context, options: SessionListOptions) => () => void
