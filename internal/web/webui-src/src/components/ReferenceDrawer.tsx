import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import type {
  BookSnapshot,
  ChapterDetail,
  Character,
  CharacterSnapshot,
  HostEvent,
  StoryBibleSnapshot,
  UISnapshot,
} from '../api/types'
import { useI18n } from '../i18n/useI18n'
import { MarkdownText } from '../MarkdownText'
import {
  DEFAULT_DRAWER_WIDTH,
  DOCKED_BREAKPOINT,
  MIN_DRAWER_WIDTH,
  SIDEBAR_WIDTH,
  clampDrawerWidth,
  getMaxDrawerWidth,
  stepDrawerWidthFromKey,
} from '../utils/drawerWidth'
import { compactNumber, formatTime } from '../utils/format'
import { getDrawerWidth, setDrawerWidth } from '../utils/preferences'
import { getUnresolvedIssueIndices } from '../utils/reviewIssues'

export type ReferenceTab = 'outline' | 'chars' | 'memory' | 'review'
type ForeshadowFilter = 'all' | 'active' | 'resolved'

const CJK_RE = /[\u4e00-\u9fff]/

function translateDimension(name: string, lang: 'vi' | 'en'): string {
  const key = name.trim().toLowerCase()
  if (lang !== 'vi') return key.replaceAll('_', ' ')
  const map: Record<string, string> = {
    consistency: 'Nhất quán',
    character: 'Nhân vật',
    pacing: 'Nhịp truyện',
    continuity: 'Liên kết cảnh',
    foreshadow: 'Phục bút',
    foreshadowing: 'Phục bút',
    aesthetic: 'Thẩm mỹ',
    prose: 'Văn phong',
    arc_structure: 'Cấu trúc hồi',
    structure: 'Cấu trúc',
    plot: 'Cốt truyện',
    dialogue: 'Đối thoại',
    world: 'Thế giới',
    worldbuilding: 'Thế giới',
    tension: 'Độ kịch tính',
    hook: 'Móc câu',
  }
  return map[key] || name.replaceAll('_', ' ')
}

function translateRole(role: string, tier: string | undefined, lang: 'vi' | 'en'): string {
  const r = role.trim().toLowerCase()
  const tKey = (tier || '').trim().toLowerCase()
  if (lang !== 'vi') return [role, tier].filter(Boolean).join(' · ')
  const roleMap: Record<string, string> = {
    protagonist: 'Nhân vật chính',
    mentor: 'Người dẫn dắt',
    antagonist: 'Phản diện',
    supporting: 'Nhân vật phụ',
    deuteragonist: 'Nhân vật thứ chính',
    ally: 'Đồng minh',
    suspect: 'Nghi phạm',
    witness: 'Nhân chứng',
    victim: 'Nạn nhân',
  }
  const tierMap: Record<string, string> = {
    core: 'Cốt lõi',
    major: 'Quan trọng',
    minor: 'Phụ',
  }
  const rLabel = roleMap[r] || role
  const tLabel = tKey ? (tierMap[tKey] || tier) : ''
  return [rLabel, tLabel].filter(Boolean).join(' · ')
}

function cleanMarkdownHeadings(text: string): string {
  return text
    .split('\n')
    .filter((line) => !/^\s*#{1,6}\s*$/.test(line))
    .join('\n')
    .trim()
}

function characterMatchesChapter(
  ch: Character,
  chapterSummaryNames: Set<string>,
  chapterContentLower: string,
): boolean {
  const lowerName = ch.name.toLowerCase()
  if (chapterSummaryNames.has(lowerName)) return true
  if (ch.name.length >= 2 && chapterContentLower.includes(lowerName)) return true
  if (ch.aliases) {
    for (const alias of ch.aliases) {
      const a = alias.trim().toLowerCase()
      if (!a) continue
      if (chapterSummaryNames.has(a)) return true
      if (a.length >= 2 && chapterContentLower.includes(a)) return true
    }
  }
  return false
}

export function ReferenceDrawer({
  open,
  sidebarOpen = false,
  onClose,
  book,
  bible,
  bibleLoading,
  onRefreshBible,
  onOpenMap,
  snapshot,
  chapter,
  events,
  activeTab,
  onTabChange,
  techOpen,
  onToggleTech,
  onSelectChapter,
}: {
  open: boolean
  sidebarOpen?: boolean
  onClose: () => void
  book: BookSnapshot | null
  bible: StoryBibleSnapshot | null
  bibleLoading: boolean
  onRefreshBible: () => void
  onOpenMap: () => void
  snapshot: UISnapshot | null
  chapter: ChapterDetail | null
  events: HostEvent[]
  activeTab: ReferenceTab
  onTabChange: (tab: ReferenceTab) => void
  techOpen: boolean
  onToggleTech: () => void
  onSelectChapter: (chapter: number) => void
}) {
  const { t, lang } = useI18n()
  const [fsFilter, setFsFilter] = useState<ForeshadowFilter>('active')

  const snapByName = useMemo(() => {
    const map = new Map<string, CharacterSnapshot>()
    for (const s of bible?.snapshots ?? []) map.set(s.name, s)
    return map
  }, [bible?.snapshots])

  const { inChapterChars, otherChars, extraSnapshots } = useMemo(() => {
    const chars = bible?.characters ?? []
    const charNames = new Set(chars.map((c) => c.name))
    const extras = (bible?.snapshots ?? []).filter((s) => !charNames.has(s.name))
    const summaryNames = new Set(
      (chapter?.summary?.characters ?? []).map((n) => n.trim().toLowerCase()),
    )
    const contentLower = (chapter?.content || '').toLowerCase()
    const inCh: Character[] = []
    const others: Character[] = []

    for (const ch of chars) {
      if (chapter && characterMatchesChapter(ch, summaryNames, contentLower)) {
        inCh.push(ch)
      } else {
        others.push(ch)
      }
    }
    return { inChapterChars: inCh, otherChars: others, extraSnapshots: extras }
  }, [bible?.characters, bible?.snapshots, chapter])

  const filteredForeshadow = useMemo(() => {
    const list = bible?.foreshadow ?? []
    if (fsFilter === 'active') return list.filter((f) => f.status !== 'resolved')
    if (fsFilter === 'resolved') return list.filter((f) => f.status === 'resolved')
    return list
  }, [bible?.foreshadow, fsFilter])

  const sortedReviews = useMemo(
    () => [...(bible?.reviews ?? [])].sort((a, b) => b.chapter - a.chapter),
    [bible?.reviews],
  )

  const unresolvedTotal = useMemo(() => {
    let count = 0
    for (const r of sortedReviews) {
      count += getUnresolvedIssueIndices(r).size
    }
    return count
  }, [sortedReviews])

  const phaseLabel = (() => {
    switch ((snapshot?.Phase || '').trim()) {
      case 'init':
        return t('phaseInit')
      case 'premise':
        return t('phasePremise')
      case 'outline':
        return t('phaseOutline')
      case 'writing':
        return t('phaseWriting')
      case 'complete':
        return t('phaseComplete')
      default:
        return t('notStarted')
    }
  })()

  const runtimeStatusLabel = (() => {
    const p = (snapshot?.Phase || '').trim()
    if (!p) return t('notStarted')
    if (snapshot?.IsRunning) return t('statusRunningLabel')
    if (p === 'complete' || snapshot?.RuntimeState === 'completed') return t('phaseComplete')
    return t('statusStoppedLabel')
  })()

  const visibleEvents = useMemo(() => {
    return events
      .filter((ev) => !(ev.Category === 'TOOL' && CJK_RE.test(ev.Summary || '')))
      .slice(-15)
      .reverse()
  }, [events])
  const totalTokensIn = snapshot?.TotalInputTokens || 0
  const totalTokensOut = snapshot?.TotalOutputTokens || 0
  const costDisplay =
    totalTokensIn + totalTokensOut > 0 && (snapshot?.TotalCostUSD || 0) === 0
      ? t('costUnknown')
      : `$${(snapshot?.TotalCostUSD || 0).toFixed(3)}${snapshot?.CostEstimated ? ` ${t('costEstimatedSuffix')}` : ''}`

  const formatActivitySummary = (ev: HostEvent): { text: string; rawOriginal?: string } => {
    const raw = (ev.Summary || '').trim()
    if (!raw) return { text: ev.Category }
    if (lang !== 'vi') return { text: raw }

    if (raw.includes('用户手动暂停') || /paused manually|manual pause/i.test(raw)) {
      return { text: t('activityLabelPaused'), rawOriginal: raw }
    }
    const approveMatch = raw.match(/(?:已放行第\s*(\d+)\s*章|approved chapter\s*(\d+))/i)
    if (approveMatch) {
      return {
        text: t('activityLabelApproved').replace('{ch}', approveMatch[1] || approveMatch[2]),
        rawOriginal: raw,
      }
    }
    if (
      raw.includes('失败裁定') ||
      raw.includes('干预裁定失败') ||
      /failure decision|intervention decision failed|deadlock decision failed/i.test(raw)
    ) {
      return { text: t('activityLabelArbiterFail'), rawOriginal: raw }
    }
    if (raw.startsWith('裁定:')) {
      return { text: `${t('activityLabelDecision')}: ${raw.slice(3).trim()}`, rawOriginal: raw }
    }
    if (/^decision:/i.test(raw)) {
      return { text: `${t('activityLabelDecision')}: ${raw.slice(9).trim()}`, rawOriginal: raw }
    }
    if (CJK_RE.test(raw)) {
      const cat =
        ev.Category === 'DISPATCH'
          ? t('activityLabelDispatch')
          : ev.Category === 'DECISION'
            ? t('activityLabelDecision')
            : ev.Category === 'ERROR'
              ? t('activityLabelError')
              : ev.Category
      const status = ev.Failed ? ` (${t('activityLabelError').toLowerCase()})` : ''
      return {
        text: `${cat}${ev.Agent ? ` · ${ev.Agent}` : ''}${status}`,
        rawOriginal: raw,
      }
    }
    return { text: raw }
  }

  const foreshadowStatusLabel = (status: string): string => {
    switch (status) {
      case 'resolved':
        return t('fsStatusResolved')
      case 'advanced':
        return t('fsStatusAdvanced')
      case 'deferred':
      case 'paused':
        return t('fsStatusDeferred')
      default:
        return t('fsStatusPlanted')
    }
  }

  const verdictInfo = (verdict: string): { label: string; tone: string } => {
    switch (verdict) {
      case 'accept':
        return { label: t('verdictAccept'), tone: 'green' }
      case 'rewrite':
        return { label: t('verdictRewrite'), tone: 'danger' }
      default:
        return { label: t('verdictPolish'), tone: 'accent' }
    }
  }

  const renderCharCard = (ch: Character) => {
    const snap = snapByName.get(ch.name)
    return (
      <article className="da-ref-card" key={ch.name}>
        <div className="da-ref-card-head">
          <div>
            <h4>{ch.name}</h4>
            <small>{translateRole(ch.role, ch.tier, lang)}</small>
          </div>
          {snap && (
            <span className="da-vol-arc-pill">
              {t('volumeLabel')} {snap.volume} · {t('arcLabel')} {snap.arc}
            </span>
          )}
        </div>
        {ch.aliases && ch.aliases.length > 0 && (
          <p className="da-ref-meta"><b>{t('aliasesLabel')}:</b> {ch.aliases.join(', ')}</p>
        )}
        <p className="da-ref-body">{ch.description}</p>
        {ch.arc && <p className="da-ref-meta"><b>{t('arcLabelShort')}:</b> {ch.arc}</p>}
        {ch.traits?.length > 0 && (
          <div className="tag-row">
            {ch.traits.map((trait) => <span className="tag-chip" key={trait}>{trait}</span>)}
          </div>
        )}
        {snap && (
          <div className="da-ref-snapshot">
            <span className="eyebrow">{t('latestSnapshotLabel')}</span>
            {snap.status && <p><b>{t('statusLabel')}:</b> {snap.status}</p>}
            {snap.motivation && <p><b>{t('motivationLabel')}:</b> {snap.motivation}</p>}
            {snap.relations && <p><b>{t('relationsLabel')}:</b> {snap.relations}</p>}
          </div>
        )}
      </article>
    )
  }

  const [preferredWidth, setPreferredWidth] = useState<number>(() => getDrawerWidth())
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : DOCKED_BREAKPOINT,
  )
  const [resizing, setResizing] = useState(false)
  const dragRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null)

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    if (!resizing) return
    document.body.classList.add('da-resizing-drawer')
    return () => {
      document.body.classList.remove('da-resizing-drawer')
    }
  }, [resizing])

  const sidebarWidth = viewportWidth >= DOCKED_BREAKPOINT && sidebarOpen ? SIDEBAR_WIDTH : 0
  const maxDrawerWidth = getMaxDrawerWidth(viewportWidth, sidebarWidth)
  const effectiveWidth = clampDrawerWidth(preferredWidth, viewportWidth, sidebarWidth)

  const commitWidth = (next: number) => {
    const clamped = clampDrawerWidth(next, viewportWidth, sidebarWidth)
    setPreferredWidth(clamped)
    setDrawerWidth(clamped)
  }

  const handleResizePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !open) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = { pointerId: e.pointerId, startX: e.clientX, startWidth: effectiveWidth }
    setResizing(true)
  }

  const handleResizePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    const next = clampDrawerWidth(
      drag.startWidth + (drag.startX - e.clientX),
      viewportWidth,
      sidebarWidth,
    )
    setPreferredWidth(next)
  }

  const finishResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    dragRef.current = null
    setResizing(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    const finalWidth = clampDrawerWidth(
      drag.startWidth + (drag.startX - e.clientX),
      viewportWidth,
      sidebarWidth,
    )
    setPreferredWidth(finalWidth)
    setDrawerWidth(finalWidth)
  }

  const handleResizeKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const next = stepDrawerWidthFromKey(e.key, effectiveWidth, viewportWidth, sidebarWidth)
    if (next === null) return
    e.preventDefault()
    commitWidth(next)
  }

  return (
    <aside
      className={`da-drawer ${open ? 'open' : 'closed'}${resizing ? ' resizing' : ''}`}
      style={{ '--da-drawer-width': `${effectiveWidth}px` } as CSSProperties}
      aria-label={t('drawerTitle')}
      aria-hidden={!open}
    >
      {open && (
        <div
          className={`da-drawer-resizer${resizing ? ' resizing' : ''}`}
          role="separator"
          aria-orientation="vertical"
          aria-label={t('drawerResizeLabel')}
          aria-valuemin={MIN_DRAWER_WIDTH}
          aria-valuemax={maxDrawerWidth}
          aria-valuenow={effectiveWidth}
          tabIndex={0}
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={finishResize}
          onPointerCancel={finishResize}
          onDoubleClick={() => commitWidth(DEFAULT_DRAWER_WIDTH)}
          onKeyDown={handleResizeKeyDown}
        />
      )}
      <div className="da-drawer-head">
        <strong>{t('drawerTitle')}</strong>
        <div className="da-drawer-head-actions">
          <button
            type="button"
            className="da-icon-btn sm"
            onClick={onRefreshBible}
            disabled={bibleLoading}
            aria-label={t('btnRefreshBible')}
            title={t('btnRefreshBible')}
          >
            ↻
          </button>
          <button
            type="button"
            className="da-icon-btn sm"
            onClick={onClose}
            aria-label={t('closeDrawer')}
            title={t('closeDrawer')}
          >
            ×
          </button>
        </div>
      </div>

      <div className="da-drawer-tabs" role="tablist" aria-label={t('drawerTitle')}>
        <button
          type="button"
          className={`da-dtab ${activeTab === 'outline' ? 'active' : ''}`}
          onClick={() => onTabChange('outline')}
        >
          {t('drawerTabOutline')}
        </button>
        <button
          type="button"
          className={`da-dtab ${activeTab === 'chars' ? 'active' : ''}`}
          onClick={() => onTabChange('chars')}
        >
          {t('drawerTabChars')}
        </button>
        <button
          type="button"
          className={`da-dtab ${activeTab === 'memory' ? 'active' : ''}`}
          onClick={() => onTabChange('memory')}
        >
          {t('drawerTabMemory')}
        </button>
        <button
          type="button"
          className={`da-dtab ${activeTab === 'review' ? 'active' : ''}`}
          onClick={() => onTabChange('review')}
        >
          {t('drawerTabReview')}
          {unresolvedTotal > 0 && (
            <span className="da-badge-count">{unresolvedTotal}</span>
          )}
        </button>
      </div>

      <div className="da-drawer-body">
        {bibleLoading && !bible ? (
          <div className="chapter-loading-box"><div className="spinner" /></div>
        ) : activeTab === 'outline' ? (
          <div className="da-ref-stack">
            {bible?.compass && (
              <section className="da-ref-card">
                <span className="eyebrow">{t('compassHeading')}</span>
                {bible.compass.estimated_scale && (
                  <p className="da-ref-meta"><b>{t('estimatedScaleLabel')}:</b> {bible.compass.estimated_scale}</p>
                )}
                {bible.compass.ending_direction && (
                  <p className="da-ref-body">{bible.compass.ending_direction}</p>
                )}
                {bible.compass.open_threads && bible.compass.open_threads.length > 0 && (
                  <div className="da-ref-sublist">
                    <b>{t('openThreadsLabel')} ({bible.compass.open_threads.length})</b>
                    <ul>
                      {bible.compass.open_threads.map((th, idx) => <li key={idx}>{th}</li>)}
                    </ul>
                  </div>
                )}
              </section>
            )}

            {(bible?.premise || snapshot?.Premise) && (
              <section className="da-ref-card">
                <span className="eyebrow">{t('milestonePremise')}</span>
                <div className="da-premise-md">
                  <MarkdownText text={cleanMarkdownHeadings(bible?.premise || snapshot?.Premise || '')} />
                </div>
              </section>
            )}

            {book?.volumes?.map((vol) => (
              <section className="da-ref-card" key={vol.index}>
                <div className="da-ref-card-head">
                  <h4>{t('volumeLabel')} {vol.index}{vol.title ? ` · ${vol.title}` : ''}</h4>
                  {vol.final && <span className="badge-pill accent">{t('finaleBadge')}</span>}
                </div>
                {vol.theme && <p className="da-ref-meta">{vol.theme}</p>}
                {vol.summary && <p className="da-ref-body">{vol.summary}</p>}
                <div className="da-arc-ref-list">
                  {vol.arcs.map((arc) => (
                    <div className="da-arc-ref-item" key={arc.index}>
                      <div className="da-arc-ref-head">
                        <b>{t('arcLabel')} {arc.index}{arc.title ? `: ${arc.title}` : ''}</b>
                        {arc.startChapter > 0 ? (
                          <button
                            type="button"
                            className="da-link-btn"
                            onClick={() => onSelectChapter(arc.startChapter)}
                          >
                            Ch. {arc.startChapter}–{arc.endChapter}
                          </button>
                        ) : (
                          <small className="da-arc-est">
                            {arc.estimatedChapters
                              ? `${t('estChaptersPrefix')}${arc.estimatedChapters} ${t('chapters')}`
                              : t('skeletonNoEstimate')}
                          </small>
                        )}
                      </div>
                      {arc.goal && <p>{arc.goal}</p>}
                      {arc.summary && <small className="da-arc-summary">{arc.summary}</small>}
                    </div>
                  ))}
                </div>
              </section>
            ))}

            {!bible?.compass && !bible?.premise && !snapshot?.Premise && !book?.volumes?.length && (
              <p className="muted-copy">{t('noOutlineDesc')}</p>
            )}
          </div>
        ) : activeTab === 'chars' ? (
          <div className="da-ref-stack">
            {bible && bible.relationships.length > 0 && (
              <button type="button" className="da-pill-btn relmap-open" onClick={onOpenMap}>
                {t('relmapOpen')}
              </button>
            )}
            {inChapterChars.length === 0 && otherChars.length === 0 && extraSnapshots.length === 0 ? (
              <p className="muted-copy">{t('charactersEmpty')}</p>
            ) : (
              <>
                {inChapterChars.length > 0 && chapter && (
                  <>
                    <div className="da-ref-group-title">
                      {t('charsInCurrentChapter').replace('{ch}', String(chapter.chapter))}
                    </div>
                    {inChapterChars.map(renderCharCard)}
                    {otherChars.length > 0 && (
                      <div className="da-ref-group-title">{t('charsOther')}</div>
                    )}
                  </>
                )}
                {otherChars.map(renderCharCard)}
                {extraSnapshots.map((snap) => (
                  <article className="da-ref-card" key={`snap-${snap.name}`}>
                    <div className="da-ref-card-head">
                      <h4>{snap.name}</h4>
                      <span className="da-vol-arc-pill">
                        {t('volumeLabel')} {snap.volume} · {t('arcLabel')} {snap.arc}
                      </span>
                    </div>
                    {snap.status && <p className="da-ref-body"><b>{t('statusLabel')}:</b> {snap.status}</p>}
                    {snap.motivation && <p className="da-ref-body"><b>{t('motivationLabel')}:</b> {snap.motivation}</p>}
                    {snap.relations && <p className="da-ref-meta"><b>{t('relationsLabel')}:</b> {snap.relations}</p>}
                  </article>
                ))}
              </>
            )}
          </div>
        ) : activeTab === 'memory' ? (
          <div className="da-ref-stack">
            <section className="da-ref-card">
              <div className="da-ref-card-head">
                <span className="eyebrow">{t('foreshadowHeading')}</span>
              </div>
              <div className="da-chip-row" style={{ marginBottom: 8 }}>
                {([
                  ['all', t('foreshadowAll')],
                  ['active', t('foreshadowActive')],
                  ['resolved', t('foreshadowResolved')],
                ] as [ForeshadowFilter, string][]).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`da-chip ${fsFilter === key ? 'active' : ''}`}
                    onClick={() => setFsFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {filteredForeshadow.length === 0 ? (
                <p className="muted-copy">{t('foreshadowEmpty')}</p>
              ) : (
                <div className="da-mem-list">
                  {filteredForeshadow.map((entry) => (
                    <div className="da-mem-row" key={entry.id}>
                      <div className="da-mem-meta">
                        <span className={`badge-pill ${entry.status === 'resolved' ? 'green' : 'accent'}`}>
                          {foreshadowStatusLabel(entry.status)}
                        </span>
                        <button type="button" className="da-link-btn" onClick={() => onSelectChapter(entry.planted_at)}>
                          Ch. {entry.planted_at}
                        </button>
                        {entry.resolved_at ? (
                          <small>→ Ch. {entry.resolved_at}</small>
                        ) : null}
                      </div>
                      <p>{entry.description}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="da-ref-card">
              <span className="eyebrow">{t('worldRulesHeading')}</span>
              {!bible?.worldRules.length ? (
                <p className="muted-copy">{t('worldRulesEmpty')}</p>
              ) : (
                <div className="da-mem-list">
                  {bible.worldRules.map((rule, idx) => (
                    <div className="da-mem-row" key={idx}>
                      <span className="badge-pill muted">{rule.category}</span>
                      <p>{rule.rule}</p>
                      {rule.boundary && <small><b>{t('boundaryLabel')}:</b> {rule.boundary}</small>}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {bible?.styleRules && (
              <details className="da-ref-card da-ref-details">
                <summary>{t('styleRulesHeading')} (V{bible.styleRules.volume}A{bible.styleRules.arc})</summary>
                {bible.styleRules.prose?.length > 0 && (
                  <div className="da-ref-sublist">
                    <b>{t('proseRulesLabel')}</b>
                    <ul>{bible.styleRules.prose.map((item, idx) => <li key={idx}>{item}</li>)}</ul>
                  </div>
                )}
                {bible.styleRules.dialogue?.length > 0 && (
                  <div className="da-ref-sublist">
                    <b>{t('dialogueVoicesLabel')}</b>
                    <ul>
                      {bible.styleRules.dialogue.map((voice, idx) => (
                        <li key={idx}><strong>{voice.name}:</strong> {voice.rules.join(' · ')}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {bible.styleRules.taboos?.length > 0 && (
                  <div className="da-ref-sublist">
                    <b>{t('taboosLabel')}</b>
                    <ul>{bible.styleRules.taboos.map((item, idx) => <li key={idx}>{item}</li>)}</ul>
                  </div>
                )}
              </details>
            )}

            {bible?.timeline && bible.timeline.length > 0 && (
              <details className="da-ref-card da-ref-details">
                <summary>{t('timelineHeading')} ({bible.timeline.length})</summary>
                <div className="da-mem-list">
                  {bible.timeline.map((ev, idx) => (
                    <div className="da-mem-row" key={idx}>
                      <div className="da-mem-meta">
                        <button type="button" className="da-link-btn" onClick={() => onSelectChapter(ev.chapter)}>
                          Ch. {ev.chapter}
                        </button>
                        {ev.time && <small>{ev.time}</small>}
                      </div>
                      <p>{ev.event}</p>
                    </div>
                  ))}
                </div>
              </details>
            )}

            {bible?.relationships && bible.relationships.length > 0 && (
              <details className="da-ref-card da-ref-details">
                <summary>{t('relationshipsHeading')} ({bible.relationships.length})</summary>
                <div className="da-mem-list">
                  {bible.relationships.map((rel, idx) => (
                    <div className="da-mem-row" key={idx}>
                      <small><b>{rel.character_a} ↔ {rel.character_b}</b> · Ch. {rel.chapter}</small>
                      <p>{rel.relation}</p>
                    </div>
                  ))}
                </div>
              </details>
            )}

            {bible?.stateChanges && bible.stateChanges.length > 0 && (
              <details className="da-ref-card da-ref-details">
                <summary>{t('stateChangesHeading')} ({bible.stateChanges.length})</summary>
                <div className="da-mem-list">
                  {bible.stateChanges.map((sc, idx) => (
                    <div className="da-mem-row" key={idx}>
                      <small><b>{sc.entity} · {sc.field}</b> · Ch. {sc.chapter}</small>
                      <p>{sc.old_value ? `${sc.old_value} → ` : ''}{sc.new_value}</p>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>
        ) : (
          <div className="da-ref-stack">
            {sortedReviews.length === 0 ? (
              <p className="muted-copy">{t('reviewsEmpty')}</p>
            ) : (
              sortedReviews.map((review, idx) => {
                const unresolvedSet = getUnresolvedIssueIndices(review)
                const scopeLabel =
                  review.scope === 'arc'
                    ? t('reviewScopeArc')
                    : review.scope === 'global'
                      ? t('reviewScopeGlobal')
                      : t('reviewScopeChapter')
                const v = verdictInfo(review.verdict)

                return (
                  <article className="da-ref-card" key={`${review.scope}-${review.chapter}-${idx}`}>
                    <div className="da-ref-card-head">
                      <div>
                        <span className="eyebrow">{scopeLabel} · Ch. {review.chapter}</span>
                      </div>
                      <div className="da-review-badges">
                        {!review.recheck && (
                          <span className="badge-pill muted">{t('notRecheckedBadge')}</span>
                        )}
                        <span className={`badge-pill ${v.tone}`}>{v.label}</span>
                      </div>
                    </div>

                    {review.summary && <p className="da-ref-body">{review.summary}</p>}

                    {review.dimensions && review.dimensions.length > 0 && (
                      <div className="da-dim-list">
                        {review.dimensions.map((dim) => (
                          <div className="da-dim-row" key={dim.dimension}>
                            <div className="da-dim-top">
                              <span>{translateDimension(dim.dimension, lang)}</span>
                              <b>{dim.score}</b>
                            </div>
                            <div className="da-dim-bar">
                              <i style={{ width: `${Math.min(100, Math.max(0, dim.score))}%` }} />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {review.issues && review.issues.length > 0 && (
                      <div className="da-mem-list" style={{ marginTop: 10 }}>
                        {review.issues.map((issue, issueIdx) => {
                          const isUnresolved = unresolvedSet.has(issueIdx)
                          const badge = !issue.requires_change
                            ? { label: t('suggestionBadge'), tone: 'muted' }
                            : isUnresolved
                              ? { label: t('unresolvedBadge'), tone: 'danger' }
                              : { label: t('reviewNoteBadge'), tone: 'muted' }
                          return (
                            <div
                              className={`da-mem-row da-issue-row ${isUnresolved ? 'unresolved' : ''}`}
                              key={issueIdx}
                            >
                              <div className="da-mem-meta">
                                <span className={`badge-pill ${badge.tone}`}>{badge.label}</span>
                                {issue.chapters && issue.chapters.length > 0 && (
                                  <span className="da-chapter-links">
                                    {issue.chapters.map((chNum) => (
                                      <button
                                        key={chNum}
                                        type="button"
                                        className="da-link-btn"
                                        onClick={() => onSelectChapter(chNum)}
                                      >
                                        Ch. {chNum}
                                      </button>
                                    ))}
                                  </span>
                                )}
                              </div>
                              <p>{issue.description}</p>
                              {issue.suggestion && <small>{issue.suggestion}</small>}
                            </div>
                          )
                        })}
                      </div>
                    )}

                    {review.recheck?.result && (
                      <div className="recheck-box" style={{ marginTop: 10 }}>
                        <span className="eyebrow">{t('recheckHeading')}</span>
                        <p>{review.recheck.result.summary}</p>
                        {review.recheck.result.unresolved_issues && review.recheck.result.unresolved_issues.length > 0 && (
                          <ul>
                            {review.recheck.result.unresolved_issues.map((item) => (
                              <li key={item.issue}>#{item.issue}: {item.evidence}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </article>
                )
              })
            )}
          </div>
        )}
      </div>

      <div className="da-drawer-foot">
        <button
          type="button"
          className="da-tech-toggle"
          onClick={onToggleTech}
          aria-expanded={techOpen}
        >
          <span>{t('techFooterTitle')} · {runtimeStatusLabel}</span>
          <span>{techOpen ? '▾' : '▸'}</span>
        </button>

        {techOpen && (
          <div className="da-tech-panel">
            <dl className="da-tech-dl">
              <div><dt>{t('phase')}</dt><dd>{phaseLabel}</dd></div>
              <div><dt>{t('model')}</dt><dd title={snapshot?.ModelName}>{snapshot?.ModelName || '—'}</dd></div>
              <div><dt>{t('cost')}</dt><dd>{costDisplay}</dd></div>
              <div><dt>{t('budget')}</dt><dd>{snapshot?.BudgetLimitUSD ? `$${snapshot.BudgetLimitUSD.toFixed(2)}` : t('unlimited')}</dd></div>
              <div><dt>{t('inputOutput')}</dt><dd>{compactNumber(totalTokensIn)} / {compactNumber(totalTokensOut)}</dd></div>
              <div><dt>{t('cacheRead')}</dt><dd>{compactNumber(snapshot?.TotalCacheReadTokens || 0)}</dd></div>
            </dl>

            <div className="da-tech-log-head">{t('activityHeading')}</div>
            <div className="da-tech-log">
              {visibleEvents.length === 0 ? (
                <p className="muted-copy" style={{ margin: 0 }}>{t('activityEmpty')}</p>
              ) : (
                visibleEvents.map((ev, idx) => {
                  const formatted = formatActivitySummary(ev)
                  return (
                    <div className={`da-tech-log-row ${ev.Level}`} key={ev.ID || `${ev.Time}-${idx}`}>
                      <time>{formatTime(ev.Time)}</time>
                      <div>
                        <span>{formatted.text}</span>
                        {formatted.rawOriginal && (
                          <details className="da-raw-log-details">
                            <summary>{t('rawLogToggle')}</summary>
                            <code>{formatted.rawOriginal}</code>
                          </details>
                        )}
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  )
}
