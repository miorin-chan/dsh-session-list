import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ArchivedFilter } from '@deepseek-ai/dsh-client-ui-workspace/src/client/tree.ts'
import type { ArchiveViewer } from './archive'
import type { ListSection } from './section'

export interface OrdinaryListScope {
  readonly excludedIds: ReadonlySet<SessionId>
  readonly archiveFilter: ArchivedFilter
  readonly viewingArchiveId: SessionId | null
}

export type SessionListOptions = {
  styles: string
  searchTimedOut: () => string
} & (
  | { role: 'watched'; section: ListSection; mountMenu: () => () => void }
  | { role: 'archive'; viewer: ArchiveViewer }
)
export type MountSessionList = (ctx: Context, options: SessionListOptions) => () => void
