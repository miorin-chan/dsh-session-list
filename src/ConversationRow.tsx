import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  HoverCard, IconEllipsisOutlineRegular, IconPauseOutlineRegular, MarqueeText, StateDot, relativeTime, useHoverMarquee,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { WorkspaceBrowserProps } from '@deepseek-ai/dsh-client-ui-workspace/client'
// @deepseek-ai/dsh-client-ui-workspace 0.3.0-rc.4, src/client/rows/Rows.tsx and Rows.module.css.
// Native SessionNodeItem and SearchResultItem always request Session access. Only share their styling here.
import css from '@deepseek-ai/dsh-client-ui-workspace/src/client/rows/Rows.module.css'
import type { ConversationCatalog } from './contract'
import type { ConversationRow } from './conversations'

interface RowProps {
  row: ConversationRow
  source: ConversationCatalog
  selected: boolean
  t: WorkspaceBrowserProps['t']
  onReveal?: (id: string) => void
  onSearchPick?: () => void
}

export function ConversationRowItem({ row, source, selected, t, onReveal, onSearchPick }: RowProps) {
  const { item } = row
  const { Menu } = source
  const [menu, setMenu] = useState<{ x: number; y: number; anchor: HTMLButtonElement }>()
  const root = useRef<HTMLDivElement>(null)
  const anchor = useRef<HTMLButtonElement>(null)
  const title = useRef<HTMLSpanElement>(null)
  const marquee = useHoverMarquee(title, { hold: !!menu })
  useEffect(() => {
    if (!onReveal) return
    root.current?.scrollIntoView({ block: 'nearest' })
    onReveal(row.id)
  }, [row.id, onReveal])
  function open() {
    if (source.open(item.id, !!item.targetId)) onSearchPick?.()
  }
  function showMenu(x?: number, y?: number) {
    const button = anchor.current
    if (!button || item.targetId) return
    root.current?.focus({ preventScroll: true })
    const rect = root.current?.getBoundingClientRect()
    const next = { anchor: button, x: x ?? rect?.left ?? 0, y: y ?? rect?.bottom ?? 0 }
    setMenu(menu && Math.hypot(menu.x - next.x, menu.y - next.y) <= 4 ? undefined : next)
  }
  const { unit, n } = relativeTime(item.updatedAt, Date.now())
  const time = unit === 'now' ? t('time.now') : t(`time.${unit}`, { n })
  const search = !!onSearchPick
  const dot = <span className={css.slot} aria-hidden>
    {item.state === 'disconnected' ? <IconPauseOutlineRegular size={12} />
      : item.state !== 'idle' && <StateDot state={item.state === 'approval' ? 'warning' : item.state === 'running' ? 'ongoing' : 'error'} />}
  </span>
  const label = <bdi className={css.meta} style={{ maxWidth: '32%', marginInlineEnd: 6 }}>{item.label}</bdi>
  const more = !item.targetId && <span className={css.rowActions} onClick={event => event.stopPropagation()}>
    <button type="button" className={css.iconButton} ref={anchor} aria-haspopup="menu" aria-expanded={!!menu}
      aria-label={t('actions.session.aria', { name: item.title })} onClick={event => {
        if (menu) setMenu(undefined)
        else {
          const rect = event.currentTarget.getBoundingClientRect()
          showMenu(rect.left, rect.bottom)
        }
      }}><IconEllipsisOutlineRegular size={14} /></button>
  </span>
  const content = <div
    ref={root} role="treeitem" tabIndex={0} aria-selected={selected} aria-description={item.description}
    data-row-key={search ? undefined : `session:${row.id}`} data-acp-conversation={item.id}
    className={clsx(search ? css.searchResultRow : css.sessionRow, selected && css.selected, !!menu && css.menuOpen)}
    onClick={open} draggable={false}
    onPointerEnter={search ? undefined : marquee.onPointerEnter} onPointerLeave={search ? undefined : marquee.onPointerLeave}
    onContextMenu={item.targetId ? undefined : event => {
      event.preventDefault()
      event.stopPropagation()
      if (!event.clientX && !event.clientY) showMenu()
      else showMenu(event.clientX, event.clientY)
    }}
    onKeyDown={event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return
      if (!item.targetId && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
        event.preventDefault()
        event.stopPropagation()
        showMenu()
      } else if (event.target === event.currentTarget && !event.shiftKey && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault()
        open()
      }
    }}
  >
    {search ? <>
      <span className={css.searchResultHeading}>{dot}<span className={css.searchResultTitle}>{item.title}</span>{label}{more}</span>
      <span className={css.searchResultMeta}>
        <span className={css.searchResultWorkspace}>{row.workspace || t('group.ungrouped')}</span>
        <span className={css.searchResultSnippet}>{item.description}</span>
      </span>
    </> : <>
      {dot}
      <MarqueeText ref={title} className={css.title}>{item.title}</MarqueeText>
      {label}
      <span className={css.rowResting}>
        <span className={clsx(css.time, item.state !== 'approval' && css.timestamp)}>
          {item.state === 'approval' ? t('status.compact.approval') : time}
        </span>
      </span>
      {more}
    </>}
  </div>
  return <>
    {search ? content : <HoverCard anchor={content} openDelayMs={800} grouped disabled={!!menu}
      copyText={item.title} copyLabel={t('copy')} copiedLabel={t('hover.copied')}
      content={<div className={css.hoverContent}>
        <div className={css.hoverTitle}>{item.title}</div>
        <div className={css.hoverPath}>{item.cwd}</div>
        <div className={css.hoverTime}>{item.label} · {item.description}</div>
      </div>} />}
    {menu && <Menu key={`${menu.x}/${menu.y}`} {...menu} id={item.id} close={() => setMenu(undefined)}
      focusHeading={() => root.current?.focus({ preventScroll: true })} />}
  </>
}
