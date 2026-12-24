import { useMemo, useState } from 'react'
import type { BookSnapshot, ChapterListItem, UISnapshot } from '../api/types'
import { useI18n } from '../i18n/useI18n'
import { compactNumber } from '../utils/format'

type FilterKind = 'all' | 'done' | 'issue'

export function ChapterSidebar({
  open,
  book,
  snapshot,
  selectedChapter,
  issueChapters,
  onOpenChapter,
  onRefreshBook,
  onCloseMobile,
}: {
  open: boolean
  book: BookSnapshot | null
  snapshot: UISnapshot | null
  selectedChapter: number
  issueChapters: Set<number>
  onOpenChapter: (chapter: number) => void
  onRefreshBook: () => void
  onCloseMobile: () => void
}) {
  const { t, lang } = useI18n()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<FilterKind>('all')
  const [collapsedVols, setCollapsedVols] = useState<Record<number, boolean>>({})

  const unsyncedSet = useMemo(
    () => new Set(book?.unsyncedChapters ?? []),
    [book?.unsyncedChapters],
  )
  const pendingRewrites = snapshot?.PendingRewrites
  const rewriteSet = useMemo(() => new Set(pendingRewrites ?? []), [pendingRewrites])
  const isRunning = Boolean(snapshot?.IsRunning)
  const activeAgent = snapshot?.Agents?.find((a) => a.State?.toLowerCase() === 'working')
  const activeAgentName = (activeAgent?.Name || '').toLowerCase()
  const nonWriterRoleBadge = (() => {
    if (!isRunning || !activeAgent || activeAgentName.includes('writer')) return ''
    if (activeAgentName.includes('editor') || activeAgentName.includes('reviewer')) return t('pinEditor')
    if (activeAgentName.includes('architect')) return t('pinArchitect')
    return t('pinWorking')
  })()

  const pinnedChapter = useMemo(() => {
    const inProg = snapshot?.InProgressChapter || 0
    if (inProg > 0) {
      const item = book?.chapters.find((c) => c.chapter === inProg)
      const isRewrite = rewriteSet.has(inProg) || item?.status === 'completed'
      const badge = isRunning
        ? nonWriterRoleBadge || (isRewrite ? t('pinRewriting') : t('pinWriting'))
        : isRewrite
          ? t('pinRewritePaused')
          : t('pinDraftPaused')
      return {
        chapter: inProg,
        title: item?.title || `${lang === 'vi' ? 'Chương' : 'Chapter'} ${inProg}`,
        badge,
        active: isRunning,
      }
    }
    if (pendingRewrites && pendingRewrites.length > 0) {
      const n = pendingRewrites[0]
      const item = book?.chapters.find((c) => c.chapter === n)
      return {
        chapter: n,
        title: item?.title || `${lang === 'vi' ? 'Chương' : 'Chapter'} ${n}`,
        badge: isRunning && nonWriterRoleBadge ? nonWriterRoleBadge : t('pinNeedsRewrite'),
        active: isRunning,
      }
    }
    return null
  }, [snapshot?.InProgressChapter, pendingRewrites, book?.chapters, rewriteSet, isRunning, nonWriterRoleBadge, lang, t])

  const normalizedQuery = search.trim().toLowerCase()

  const handleSelect = (chapterNum: number) => {
    onOpenChapter(chapterNum)
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      onCloseMobile()
    }
  }

  const renderChapterButton = (item: ChapterListItem) => {
    const isSelected = selectedChapter === item.chapter
    const hasIssue = issueChapters.has(item.chapter)
    const isUnsynced = unsyncedSet.has(item.chapter)
    const charLabel =
      item.wordCount > 0 ? `${compactNumber(item.wordCount)} ${t('wordsCount')}` : t('notWrittenYet')

    return (
      <button
        key={item.chapter}
        type="button"
        className={`da-toc-item ${isSelected ? 'selected' : ''}`}
        onClick={() => handleSelect(item.chapter)}
      >
        <span className={`chapter-dot ${item.status}`} />
        <span className="da-toc-copy">
          <b className="da-toc-title">
            Ch. {item.chapter}
            {item.title ? ` · ${item.title}` : ''}
          </b>
          <span className="da-toc-sub">
            <em>{charLabel}</em>
            {isUnsynced && (
              <span className="da-toc-pill warn">{t('unsyncedBadge')}</span>
            )}
            {hasIssue && (
              <span className="da-issue-flag" title={t('filterIssue')} aria-label={t('filterIssue')}>!</span>
            )}
          </span>
        </span>
      </button>
    )
  }

  const volumes = book?.volumes
  const hasVolumes = Boolean(volumes && volumes.length > 0 && book?.chapters.length)
  const filteredChapters = useMemo(() => {
    return (book?.chapters ?? []).filter((item) => {
      if (filter === 'done' && item.status !== 'completed') return false
      if (filter === 'issue' && !issueChapters.has(item.chapter)) return false
      if (!normalizedQuery) return true
      const chLabel = `${lang === 'vi' ? 'chương' : 'chapter'} ${item.chapter}`
      return (
        chLabel.includes(normalizedQuery) ||
        String(item.chapter) === normalizedQuery ||
        (item.title || '').toLowerCase().includes(normalizedQuery) ||
        (item.coreEvent || '').toLowerCase().includes(normalizedQuery)
      )
    })
  }, [book?.chapters, filter, normalizedQuery, issueChapters, lang])

  return (
    <aside className={`da-sidebar ${open ? 'open' : 'closed'}`} aria-label={t('outlineRailHeading')}>
      <div className="da-sidebar-tools">
        <div className="da-search-row">
          <input
            type="search"
            className="da-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('searchChapters')}
            aria-label={t('searchChapters')}
          />
          <button
            type="button"
            className="da-icon-btn sm"
            onClick={onRefreshBook}
            aria-label={t('refreshOutline')}
            title={t('refreshOutline')}
          >
            ↻
          </button>
        </div>
        <div className="da-chip-row" role="tablist" aria-label={t('outlineRailHeading')}>
          <button
            type="button"
            className={`da-chip ${filter === 'all' ? 'active' : ''}`}
            onClick={() => setFilter('all')}
          >
            {t('filterAll')}
          </button>
          <button
            type="button"
            className={`da-chip ${filter === 'done' ? 'active' : ''}`}
            onClick={() => setFilter('done')}
          >
            {t('filterDone')}
          </button>
          <button
            type="button"
            className={`da-chip ${filter === 'issue' ? 'active' : ''}`}
            onClick={() => setFilter('issue')}
          >
            {t('filterIssue')}
            {issueChapters.size > 0 && <span className="da-chip-count">{issueChapters.size}</span>}
          </button>
        </div>
      </div>

      <div className="da-toc-scroll">
        {pinnedChapter && (
          <button
            type="button"
            className={`da-pinned ${pinnedChapter.active ? 'active' : 'paused'} ${selectedChapter === pinnedChapter.chapter ? 'selected' : ''}`}
            onClick={() => handleSelect(pinnedChapter.chapter)}
          >
            <span className={pinnedChapter.active ? 'da-pulse-dot' : 'da-static-dot'} />
            <span className="da-toc-copy">
              <b>{lang === 'vi' ? 'Chương' : 'Chapter'} {pinnedChapter.chapter}</b>
              <small>{pinnedChapter.title}</small>
            </span>
            <span className="da-pin-badge">{pinnedChapter.badge}</span>
          </button>
        )}

        {!book?.chapters.length ? (
          <p className="empty-rail">{t('emptyOutline')}</p>
        ) : filteredChapters.length === 0 ? (
          <p className="empty-rail">{t('noChaptersMatch')}</p>
        ) : hasVolumes && volumes ? (
          volumes.map((vol) => {
            const isCollapsed = Boolean(collapsedVols[vol.index])
            const volFiltered = filteredChapters.filter((ch) => ch.volume === vol.index)
            const hasSkeletonArcs = vol.arcs.some((arc) => arc.startChapter === 0 && arc.endChapter === 0)
            if (volFiltered.length === 0 && (normalizedQuery || filter !== 'all' || !hasSkeletonArcs)) {
              return null
            }
            return (
              <div className="rail-volume-group" key={vol.index}>
                <button
                  type="button"
                  className="rail-volume-toggle"
                  onClick={() => setCollapsedVols((prev) => ({ ...prev, [vol.index]: !prev[vol.index] }))}
                >
                  <span>{isCollapsed ? '▸' : '▾'}</span>
                  <b>{t('volumeLabel')} {vol.index}{vol.title ? `: ${vol.title}` : ''}</b>
                </button>
                {!isCollapsed && vol.arcs.map((arc) => {
                  const arcChapters = volFiltered.filter((ch) => ch.arc === arc.index)
                  if (arcChapters.length === 0) {
                    if (normalizedQuery || filter !== 'all') return null
                    const estText = arc.estimatedChapters
                      ? ` · ${t('estChaptersPrefix')}${arc.estimatedChapters} ${t('chapters')}`
                      : ` · ${t('skeletonNoEstimate')}`
                    return (
                      <div className="rail-arc-skeleton" key={arc.index}>
                        {t('arcLabel')} {arc.index}{arc.title ? `: ${arc.title}` : ''}{estText}
                      </div>
                    )
                  }
                  return (
                    <div className="rail-arc-group" key={arc.index}>
                      <div className="rail-arc-label">
                        {t('arcLabel')} {arc.index}{arc.title ? ` · ${arc.title}` : ''}
                      </div>
                      {arcChapters.map(renderChapterButton)}
                    </div>
                  )
                })}
              </div>
            )
          })
        ) : (
          filteredChapters.map(renderChapterButton)
        )}
      </div>
    </aside>
  )
}
