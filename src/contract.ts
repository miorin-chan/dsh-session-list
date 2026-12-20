import type { Context } from '@deepseek-ai/cordis'
import type { ArchiveViewer } from './archive-service'
import type { ListSection } from './section'
export type { OrdinaryListScope } from './scope'

export type SessionListOptions = {
  styles: string
  searchTimedOut: () => string
} & (
  | { role: 'watched'; section: ListSection; mountMenu: () => () => void }
  | { role: 'archive'; viewer: ArchiveViewer }
)
export type MountSessionList = (ctx: Context, options: SessionListOptions) => () => void
