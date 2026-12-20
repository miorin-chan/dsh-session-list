import type { SessionId } from '@deepseek-ai/dsh-session/types'

export const ARCHIVE_VIEWER_SERVICE = 'miorinArchivedSessionViewer'
export const ARCHIVE_READ = 'session/events'
export const ARCHIVE_FOLLOW = 'session/follow'
/**
 * The viewer keeps plugin controls in an archived chat inert unless the element or an ancestor carries this
 * attribute. A plugin sets it only on controls that neither write to the archived Session nor run its model:
 * reading, navigating to another chat, or starting a new one.
 */
export const ARCHIVE_SAFE = 'data-archive-safe'

interface Services { get(name: typeof ARCHIVE_VIEWER_SERVICE): unknown }
interface ArchiveOpener { open(id: SessionId): boolean }

export interface ArchiveViewer extends ArchiveOpener {
  viewing: {
    getSnapshot(): SessionId | null
    subscribe(listener: () => void): () => void
  }
  viewLabel(): string
}

/** Navigation needs only open(). The browser also needs a live selection and an accessible label. */
export function getArchiveOpener(ctx: Services): ArchiveOpener | undefined {
  try {
    const value = ctx.get(ARCHIVE_VIEWER_SERVICE)
    if (typeof value === 'object' && value !== null && 'open' in value && typeof value.open === 'function') {
      return value as ArchiveOpener
    }
  } catch { /* A retiring service can no longer accept a handoff. */ }
}

/** An explicit rejection concerns one id. A broken or missing service affects all destinations. */
export function requestArchive(ctx: Services, id: SessionId): boolean | undefined {
  return openArchive(getArchiveOpener(ctx), id)
}

export function openArchive(opener: ArchiveOpener | undefined, id: SessionId): boolean | undefined {
  try {
    const accepted: unknown = opener?.open(id)
    if (typeof accepted === 'boolean') return accepted
    // Keep the caller focused if an incompatible async implementation returns a rejected promise.
    if (accepted != null) void Promise.resolve(accepted).catch(() => {})
  } catch { /* The provider disappeared or failed to open this session. */ }
}
