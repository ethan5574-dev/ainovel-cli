import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, Route, Routes, useBlocker, useLocation, useNavigate, useParams } from 'react-router-dom'
import * as api from '../api/client'
import type { BookSnapshot, ChapterDetail, StoryBibleSnapshot, UISnapshot, WritingSettings } from '../api/types'
import { ChapterSidebar } from '../components/ChapterSidebar'
import { ComposerDock } from '../components/ComposerDock'
import { ReferenceDrawer, type ReferenceTab } from '../components/ReferenceDrawer'
import { RelationshipMap } from '../components/RelationshipMap'
import { CoCreateModal, ExportModal, ImportModal } from '../components/Modals'
import { SettingsModal, type SettingsTab } from '../components/SettingsModal'
import { Select } from '../components/Select'
import { useI18n } from '../i18n/useI18n'
import { MarkdownText } from '../MarkdownText'
import {
  useConnectionStatus,
  useEventLog,
  useImportEvent,
  useSnapshot,
  useStreamBuffer,
} from '../state/sseHooks'
import { formatApiError } from '../utils/apiErrors'
import { compactNumber } from '../utils/format'
import {
  getDismissedAlertKey,
  getStopAfterRevision,
  setDismissedAlertKey as persistDismissedAlertKey,
  setStopAfterRevision,
} from '../utils/preferences'
import { resolvePrimaryAction, type PrimaryAction } from '../utils/primaryAction'
import { computeIssueChapters } from '../utils/reviewIssues'
import { classifyProviderError, detectRuntimeStopAlert } from '../utils/runtimeErrors'
import { ManuscriptView } from './ManuscriptView'

type ModalName = 'settings' | 'import' | 'export' | 'cocreate' | 'relmap' | null

const STORY_LANGUAGES: Record<string, string> = {
  auto: 'Tự động theo đề bài',
  vi: 'Tiếng Việt',
  en: 'English',
  zh: '中文',
  ja: '日本語',
  ko: '한국어',
  fr: 'Français',
  de: 'Deutsch',
  es: 'Español',
}

function pickNearestChapter(target: number, chapters: BookSnapshot['chapters']): number {
  if (!chapters.length) return 1
  if (target < chapters[0].chapter) return chapters[0].chapter
  const last = chapters[chapters.length - 1]
  if (target > last.chapter) {
    const completed = chapters.filter((c) => c.status === 'completed')
    return completed.length ? completed[completed.length - 1].chapter : last.chapter
  }
  let best = chapters[0].chapter
  let bestDist = Math.abs(best - target)
  for (const ch of chapters) {
    const dist = Math.abs(ch.chapter - target)
    if (dist < bestDist) {
      best = ch.chapter
      bestDist = dist
    }
  }
  return best
}

export function Dashboard() {
  const { t, lang, setLang } = useI18n()
  const langRef = useRef(lang)
  useEffect(() => { langRef.current = lang }, [lang])
  const navigate = useNavigate()
  const location = useLocation()

  const status = useConnectionStatus()
  const snapshot = useSnapshot()
  const events = useEventLog()
  const stream = useStreamBuffer()
  const importEvent = useImportEvent()

  const [book, setBook] = useState<BookSnapshot | null>(null)
  const [bible, setBible] = useState<StoryBibleSnapshot | null>(null)
  const [bibleLoading, setBibleLoading] = useState(false)
  const [configuredProviders, setConfiguredProviders] = useState<string[]>([])
  const [chapter, setChapter] = useState<ChapterDetail | null>(null)
  const [selectedChapter, setSelectedChapter] = useState(0)
  const [chapterLoading, setChapterLoading] = useState(false)
  const [manuscriptDirty, setManuscriptDirty] = useState(false)
  const loadedChapterRef = useRef(0)

  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 768,
  )
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerTab, setDrawerTab] = useState<ReferenceTab>('outline')
  const [techOpen, setTechOpen] = useState(false)
  const [overflowOpen, setOverflowOpen] = useState(false)
  const menuWrapRef = useRef<HTMLDivElement | null>(null)
  const settingsOpenerRef = useRef<HTMLElement | null>(null)

  const [modal, setModal] = useState<ModalName>(null)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('writing')
  const [coCreateStage, setCoCreateStage] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [startSettings, setStartSettings] = useState<WritingSettings | null>(null)
  const initialStartSettingsRef = useRef<WritingSettings | null>(null)
  // D2: New books default to 'review' (never overwritten by snapshot.AdvanceMode when no book exists).
  const [startMode, setStartMode] = useState<api.AdvanceMode>('review')
  // D1: After AI finishes revising in auto mode, default to stopping for user review.
  const [stopAfterRevision, setStopAfterRevisionState] = useState<boolean>(() => getStopAfterRevision())
  const [composerScopeChapter, setComposerScopeChapter] = useState<number | null>(null)
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null)

  const handleStopAfterRevisionChange = useCallback((value: boolean) => {
    setStopAfterRevisionState(value)
    setStopAfterRevision(value)
  }, [])

  const handleAskAIRevise = useCallback((chapterNum: number) => {
    setComposerScopeChapter(chapterNum)
    window.requestAnimationFrame(() => composerInputRef.current?.focus())
  }, [])

  const [busy, setBusy] = useState(false)
  const [isSyncing, setIsSyncing] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [checkingModel, setCheckingModel] = useState(false)
  const [checkError, setCheckError] = useState<{ title: string; detail?: string } | null>(null)
  const [dismissedAlertKey, setDismissedAlertKey] = useState<string | null>(() => getDismissedAlertKey())
  const [redirectNotice, setRedirectNotice] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // Guard all in-app navigation (TOC, Prev/Next, and browser Back/Forward) when editing has unsaved changes.
  const blocker = useBlocker(manuscriptDirty)
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    if (window.confirm(t('unsavedChangesConfirm'))) {
      setManuscriptDirty(false)
      blocker.proceed()
    } else {
      blocker.reset()
    }
  }, [blocker, t])

  // Guard browser reload/tab close when editing has unsaved changes.
  useEffect(() => {
    if (!manuscriptDirty) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [manuscriptDirty])

  const isImporting = Boolean(
    importEvent &&
      !importEvent.error &&
      importEvent.stage &&
      importEvent.stage !== 'done' &&
      importEvent.stage !== 'complete',
  )

  // §3.5: "Needs edit" counts ONLY PendingRewrites + recheck.result.unresolved_issues.
  const issueChapters = useMemo(
    () => computeIssueChapters(snapshot?.PendingRewrites, bible?.reviews),
    [snapshot?.PendingRewrites, bible?.reviews],
  )

  const rawStopAlert = useMemo(
    () => detectRuntimeStopAlert(snapshot, events, lang, configuredProviders),
    [snapshot, events, lang, configuredProviders],
  )
  const stopAlert =
    rawStopAlert && rawStopAlert.kind !== 'budget' && rawStopAlert.eventKey === dismissedAlertKey
      ? null
      : rawStopAlert

  const primaryAction = useMemo(
    () =>
      resolvePrimaryAction({
        snapshot,
        book,
        connectionStatus: status,
        isSyncing,
        isImporting,
        isBudgetExceeded: stopAlert?.kind === 'budget',
        lang,
      }),
    [snapshot, book, status, isSyncing, isImporting, stopAlert?.kind, lang],
  )

  const phase = (snapshot?.Phase || '').trim()
  const hasBook = Boolean(phase)
  const isOutlining =
    hasBook &&
    (phase === 'init' || phase === 'premise' || phase === 'outline') &&
    !book?.chapters.length

  const refreshBook = useCallback(() => api.getBook().then(setBook).catch(() => undefined), [])
  const refreshBible = useCallback(() => {
    setBibleLoading(true)
    return api
      .getBible()
      .then((res) => {
        setBible(res)
        setBibleLoading(false)
      })
      .catch(() => setBibleLoading(false))
  }, [])
  const refreshProviders = useCallback(() => {
    api
      .getModelConfiguration()
      .then((cfg) => setConfiguredProviders((cfg.Providers || []).map((p) => p.Name)))
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    void refreshBook()
    void refreshBible()
  }, [refreshBook, refreshBible, snapshot?.CompletedCount, snapshot?.TotalChapters, snapshot?.Phase])

  useEffect(() => {
    refreshProviders()
  }, [refreshProviders])

  // Only load start settings when we KNOW there is no book (snapshot loaded & Phase empty).
  useEffect(() => {
    if (primaryAction.kind !== 'none') return
    api.getWritingSettings().then((ws) => {
      initialStartSettingsRef.current = ws
      setStartSettings(ws)
    }).catch(() => undefined)
  }, [primaryAction.kind])

  // Sync URL `/chapters/:n` -> selectedChapter ONLY after navigation succeeds, and clamp out-of-range numbers.
  useEffect(() => {
    const match = location.pathname.match(/^\/chapters\/(\d+)/)
    if (!match) return
    const n = Number(match[1])
    if (book?.chapters.length) {
      const exists = book.chapters.some((c) => c.chapter === n)
      if (!exists) {
        const fallback = pickNearestChapter(n, book.chapters)
        setSelectedChapter(fallback)
        navigate(`/chapters/${fallback}`, { replace: true })
        return
      }
    }
    if (n > 0 && n !== selectedChapter) {
      setSelectedChapter(n)
    }
  }, [location.pathname, book?.chapters, selectedChapter, navigate])

  useEffect(() => {
    if (!selectedChapter && book?.chapters.length && !location.pathname.startsWith('/chapters/')) {
      const completed = book.chapters.filter((item) => item.status === 'completed')
      const initial = completed[completed.length - 1]?.chapter || book.chapters[0]?.chapter || 1
      setSelectedChapter(initial)
    }
  }, [book, selectedChapter, location.pathname])

  useEffect(() => {
    if (!selectedChapter) return
    let active = true
    const isSwitchingChapter = loadedChapterRef.current !== selectedChapter
    if (isSwitchingChapter) {
      setChapterLoading(true)
    }
    api.getChapter(selectedChapter)
      .then((res) => {
        if (active) {
          loadedChapterRef.current = res.chapter
          setChapter(res)
          setChapterLoading(false)
        }
      })
      .catch((err) => {
        if (active) {
          if (isSwitchingChapter) setNotice(formatApiError(err, langRef.current))
          setChapterLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [selectedChapter, snapshot?.CompletedCount])

  // Close overflow menu on outside click, and Esc closes menu or drawer.
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (overflowOpen && menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setOverflowOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (modal !== null) return
      if (overflowOpen) setOverflowOpen(false)
      else if (drawerOpen) setDrawerOpen(false)
    }
    document.addEventListener('click', onDocClick)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('click', onDocClick)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [overflowOpen, drawerOpen, modal])

  function openChapter(value: number) {
    if (value === selectedChapter && location.pathname === `/chapters/${value}`) return
    if (value === selectedChapter && manuscriptDirty) return
    navigate(`/chapters/${value}`)
  }

  function openSettings(tab: SettingsTab = 'writing') {
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (active && menuWrapRef.current?.contains(active)) {
      settingsOpenerRef.current = menuWrapRef.current.querySelector<HTMLElement>('button')
    } else {
      settingsOpenerRef.current = active
    }
    setOverflowOpen(false)
    setSettingsTab(tab)
    setModal('settings')
  }

  function toggleDrawer() {
    setDrawerOpen((prev) => {
      const next = !prev
      if (next && typeof window !== 'undefined' && window.innerWidth < 1280) {
        setSidebarOpen(false)
      }
      return next
    })
  }

  async function run(action: () => Promise<unknown>, success?: string) {
    setNotice(null)
    setBusy(true)
    try {
      await action()
      if (success) setNotice(success)
    } catch (err) {
      setNotice(formatApiError(err, lang))
    } finally {
      setBusy(false)
    }
  }

  async function handleCheckModel() {
    setCheckingModel(true)
    setCheckError(null)
    setRedirectNotice(null)
    try {
      const res = await api.checkCurrentModel()
      if (rawStopAlert?.eventKey) {
        setDismissedAlertKey(rawStopAlert.eventKey)
        persistDismissedAlertKey(rawStopAlert.eventKey)
      }
      setNotice(t('checkConnectionOk'))
      if (res.redirected && res.actualModel) {
        setRedirectNotice(
          t('modelRedirectNotice')
            .replace('{configured}', res.configuredModel)
            .replace('{actual}', res.actualModel),
        )
      }
    } catch (err) {
      const classified = classifyProviderError(
        formatApiError(err, lang),
        snapshot?.Provider || '',
        lang,
        configuredProviders,
      )
      setCheckError({ title: classified.title, detail: classified.detail })
    } finally {
      setCheckingModel(false)
    }
  }

  async function handleSyncRevisions() {
    setNotice(null)
    setSyncError(null)
    setIsSyncing(true)
    try {
      await api.syncRevisions()
      await refreshBook()
      setNotice(t('chapterCommitted'))
    } catch (err) {
      setSyncError(formatApiError(err, lang))
    } finally {
      setIsSyncing(false)
    }
  }

  async function handlePrimaryAction() {
    if (primaryAction.disabled) return
    switch (primaryAction.endpoint) {
      case '/api/abort':
        await run(() => api.abort())
        break
      case '/api/export':
        setModal('export')
        break
      case '/api/revisions/sync':
        await handleSyncRevisions()
        break
      case '/api/next':
        await run(() => api.advanceNext())
        break
      case '/api/resume':
        await run(() => api.resume())
        break
      default:
        break
    }
  }

  async function handleReopen() {
    setOverflowOpen(false)
    if (book?.revisionError) {
      setNotice(`${t('revisionErrorTitle')}${book.revisionError}`)
      return
    }
    if ((book?.unsyncedChapters?.length ?? 0) > 0) {
      setNotice(t('reopenNeedsSyncHint'))
      return
    }
    const direction = window.prompt(t('reopenPrompt'), '')
    if (direction === null) return
    await run(() => api.reopen(direction))
  }

  async function openCoCreate() {
    setOverflowOpen(false)
    if (!hasBook) {
      setCoCreateStage(false)
      setModal('cocreate')
      return
    }
    setNotice(null)
    try {
      await api.pauseForCoCreate()
      setCoCreateStage(true)
      setModal('cocreate')
    } catch (err) {
      setNotice(formatApiError(err, lang))
    }
  }

  async function startNewBook(event: React.FormEvent) {
    event.preventDefault()
    if (!prompt.trim()) return
    await run(async () => {
      // R2: Never call legacy saveWritingSettings (which overwrites global config.json with
      // book language, roles, and budget). Send only changed fields via applySettings.
      const patch: Record<string, unknown> = { advanceMode: startMode }
      const initial = initialStartSettingsRef.current
      if (startSettings) {
        const nextLang = startSettings.language || 'auto'
        const initLang = initial?.bookLanguage || initial?.language || 'auto'
        if (nextLang !== initLang) {
          patch.bookLanguage = nextLang
        }
        const nextStyle = startSettings.style || 'default'
        const initStyle = initial?.style || 'default'
        if (nextStyle !== initStyle) {
          patch.style = nextStyle
        }
      }
      await api.applySettings(patch)
      await api.start(prompt)
    })
  }

  function handleStopAlertAction() {
    if (!stopAlert) return
    if (stopAlert.actionTarget === 'settings-budget') {
      openSettings('budget')
    } else if (stopAlert.actionTarget === 'settings-models') {
      openSettings('models')
    } else {
      void run(() => api.resume())
    }
  }

  const bookTitle = snapshot?.BookTitle || book?.name || (hasBook ? t('defaultStoryTitle') : 'AINOVEL')
  const totalChapters = snapshot?.TotalChapters || book?.chapters.length || 0
  const completedCount = snapshot?.CompletedCount || 0
  const totalChars = snapshot?.TotalWordCount || 0
  const isComplete = phase === 'complete' || snapshot?.RuntimeState === 'completed'
  const connectionLost = status === 'reconnecting' || status === 'closed'
  const isInitialLoading = primaryAction.kind === 'loading' || (!snapshot && !connectionLost)

  const primaryBtnClass =
    primaryAction.variant === 'running'
      ? 'da-pill-btn running'
      : primaryAction.variant === 'warn'
        ? 'da-pill-btn warn'
        : 'da-pill-btn primary'

  const renderMainCanvas = () => {
    if (isInitialLoading) {
      return (
        <div className="da-loading-canvas" data-testid="loading-canvas">
          <div className="spinner" />
          <p>{t('loadingStudio')}</p>
        </div>
      )
    }

    if (snapshot && !hasBook) {
      return (
        <CreateNovelCanvas
          prompt={prompt}
          setPrompt={setPrompt}
          settings={startSettings}
          setSettings={setStartSettings}
          advanceMode={startMode}
          setAdvanceMode={setStartMode}
          busy={busy}
          onSubmit={(e) => void startNewBook(e)}
          onOpenCoCreate={() => void openCoCreate()}
          onOpenImport={() => setModal('import')}
        />
      )
    }

    if (isOutlining) {
      return (
        <OutliningCanvas
          snapshot={snapshot}
          stream={stream}
          primaryAction={primaryAction}
          onPrimaryAction={() => void handlePrimaryAction()}
        />
      )
    }

    return (
      <ManuscriptView
        book={book}
        chapter={chapter}
        snapshot={snapshot}
        selected={selectedChapter}
        loading={chapterLoading}
        stream={stream}
        primaryAction={primaryAction}
        isSyncing={isSyncing}
        onPrimaryAction={() => void handlePrimaryAction()}
        onRequestSync={() => void handleSyncRevisions()}
        onOpenExport={() => setModal('export')}
        onReopenBook={() => void handleReopen()}
        onSelect={openChapter}
        onAskAIRevise={handleAskAIRevise}
        onDirtyChange={setManuscriptDirty}
        onNotice={setNotice}
        onChapterUpdated={(updated) => {
          void refreshBook()
          api.getChapter(updated.chapter).then(setChapter).catch(() => undefined)
          if (updated.syncError) {
            setSyncError(updated.syncError)
          }
        }}
      />
    )
  }

  return (
    <div className="da-app">
      <header className="da-topbar">
        <div className="da-topbar-left">
          <button
            type="button"
            className={`da-icon-btn ${sidebarOpen ? 'active' : ''}`}
            onClick={() => setSidebarOpen((v) => !v)}
            aria-label={t('toggleSidebar')}
            aria-expanded={sidebarOpen}
            title={t('toggleSidebar')}
          >
            ☰
          </button>
          <button
            type="button"
            className="da-pill-btn da-library-btn"
            onClick={() => navigate('/library')}
            aria-label={t('libTitle')}
            title={t('libTitle')}
            data-testid="library-btn"
          >
            <span className="da-brand-mark" aria-hidden="true">A</span>
            <span className="da-library-btn-label">{t('libTitle')}</span>
          </button>
          <div className="da-book-meta">
            <span className="da-book-title" data-testid="book-title">{bookTitle}</span>
            {hasBook && (
              <span className="da-book-progress">
                {completedCount} / {totalChapters} {t('chapters')} · {compactNumber(totalChars)} {t('words')}
              </span>
            )}
          </div>
        </div>

        <div className="da-topbar-right">
          <button
            type="button"
            className={`da-pill-btn da-drawer-btn ${drawerOpen ? 'active' : ''}`}
            onClick={toggleDrawer}
            aria-expanded={drawerOpen}
            aria-label={t('drawerTitle')}
          >
            <span aria-hidden="true">◈</span>
            <span className="da-drawer-btn-label">{t('drawerToggle')}</span>
            {issueChapters.size > 0 && (
              <span className="da-badge-count">{issueChapters.size}</span>
            )}
          </button>

          {primaryAction.kind !== 'none' && (
            <button
              type="button"
              className={primaryBtnClass}
              disabled={primaryAction.disabled || busy}
              onClick={() => void handlePrimaryAction()}
              data-testid="primary-action-btn"
            >
              {primaryAction.variant === 'running' && <span className="da-pulse-dot" />}
              {primaryAction.label}
            </button>
          )}

          <div className="da-menu-wrap" ref={menuWrapRef}>
            <button
              type="button"
              className="da-icon-btn"
              onClick={() => setOverflowOpen((v) => !v)}
              aria-label={t('moreActions')}
              aria-expanded={overflowOpen}
              title={t('moreActions')}
            >
              ⋯
            </button>
            {overflowOpen && (
              <div className="da-menu" role="menu">
                <button type="button" className="da-menu-item" role="menuitem" onClick={() => void openCoCreate()}>
                  <span className="da-menu-item-label"><span className="da-menu-ico" aria-hidden="true">✦</span>{t('coCreateMenuItem')}</span>
                </button>
                <button
                  type="button"
                  className="da-menu-item"
                  role="menuitem"
                  onClick={() => { setOverflowOpen(false); setModal('import') }}
                >
                  <span className="da-menu-item-label"><span className="da-menu-ico" aria-hidden="true">⇧</span>{t('btnImport')}</span>
                </button>
                <button
                  type="button"
                  className="da-menu-item"
                  role="menuitem"
                  disabled={!completedCount}
                  onClick={() => { setOverflowOpen(false); setModal('export') }}
                >
                  <span className="da-menu-item-label"><span className="da-menu-ico" aria-hidden="true">⇩</span>{t('btnExport')}</span>
                </button>
                {isComplete && (
                  <button
                    type="button"
                    className="da-menu-item"
                    role="menuitem"
                    disabled={busy || Boolean(book?.revisionError) || (book?.unsyncedChapters?.length ?? 0) > 0}
                    title={(book?.unsyncedChapters?.length ?? 0) > 0 ? t('reopenNeedsSyncHint') : undefined}
                    onClick={() => void handleReopen()}
                  >
                    <span className="da-menu-item-label"><span className="da-menu-ico" aria-hidden="true">↺</span>{t('reopenMenuItem')}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="da-menu-item has-sep"
                  role="menuitem"
                  onClick={() => openSettings('writing')}
                >
                  <span className="da-menu-item-label"><span className="da-menu-ico" aria-hidden="true">{'⚙\uFE0E'}</span>{t('btnSettings')}</span>
                </button>
                <button
                  type="button"
                  className="da-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setOverflowOpen(false)
                    setDrawerOpen(true)
                    setTechOpen(true)
                    if (typeof window !== 'undefined' && window.innerWidth < 1280) {
                      setSidebarOpen(false)
                    }
                  }}
                >
                  <span className="da-menu-item-label"><span className="da-menu-ico" aria-hidden="true">ⓘ</span>{t('techMenuItem')}</span>
                </button>
                <button
                  type="button"
                  className="da-menu-item"
                  role="menuitem"
                  onClick={() => { setLang(lang === 'vi' ? 'en' : 'vi'); setOverflowOpen(false) }}
                >
                  <span className="da-menu-item-label"><span className="da-menu-ico" aria-hidden="true">⇄</span>{t('switchLanguage')}</span>
                  <small>{lang === 'vi' ? 'EN' : 'VI'}</small>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="da-shell">
        {hasBook && (
          <ChapterSidebar
            open={sidebarOpen}
            book={book}
            snapshot={snapshot}
            selectedChapter={selectedChapter}
            issueChapters={issueChapters}
            onOpenChapter={openChapter}
            onRefreshBook={() => void refreshBook()}
            onCloseMobile={() => setSidebarOpen(false)}
          />
        )}

        <main className="da-main">
          {connectionLost && (
            <div className="da-strip warn" role="status">
              <span>{t('connectionLostBanner')}</span>
            </div>
          )}

          {isSyncing && (
            <div className="da-strip info" role="status" data-testid="syncing-strip">
              <span>{t('syncInProgressBanner')}</span>
            </div>
          )}

          {syncError && !isSyncing && (
            <div className="da-strip error" role="alert" data-testid="sync-error-strip">
              <span>
                <strong>{t('syncFailedRetryPrefix')}</strong>
                {syncError}
              </span>
              <div className="da-strip-actions">
                <button type="button" className="da-pill-btn warn" onClick={() => void handleSyncRevisions()}>
                  {t('btnRetry')}
                </button>
                <button type="button" className="da-icon-btn sm" onClick={() => setSyncError(null)} aria-label={t('dismissNotice')}>
                  ×
                </button>
              </div>
            </div>
          )}

          {book?.revisionError && (
            <div className="da-strip error" role="alert">
              <span>
                <strong>{t('revisionErrorTitle')}</strong>
                {book.revisionError}
              </span>
            </div>
          )}

          {snapshot?.HasAdvanceHold && (
            <div className="da-strip info" role="status" data-testid="advance-hold-strip">
              <span>
                <strong>{t('advanceHoldPrefix')}</strong>
                {snapshot.AdvanceHoldReason || t('advanceHoldDefaultReason')}
              </span>
            </div>
          )}

          {redirectNotice && (
            <div className="da-strip warn" role="status" data-testid="model-redirect-strip">
              <span>{redirectNotice}</span>
              <div className="da-strip-actions">
                <button type="button" className="da-pill-btn" onClick={() => openSettings('models')}>
                  {t('btnSettings')}
                </button>
                <button type="button" className="da-icon-btn sm" onClick={() => setRedirectNotice(null)} aria-label={t('dismissNotice')}>
                  ×
                </button>
              </div>
            </div>
          )}

          {checkError && (
            <div className="da-error-card" role="alert" data-testid="model-check-error">
              <div className="da-error-main">
                <strong>{checkError.title}</strong>
                {checkError.detail && (
                  <details className="da-error-details">
                    <summary>{t('errorDetailToggle')}</summary>
                    <code>{checkError.detail}</code>
                  </details>
                )}
              </div>
              <div className="da-error-actions">
                <button
                  type="button"
                  className="da-pill-btn"
                  disabled={checkingModel}
                  onClick={() => void handleCheckModel()}
                >
                  {checkingModel ? t('checkingConnection') : t('btnCheckAgain')}
                </button>
                <button type="button" className="da-icon-btn sm" onClick={() => setCheckError(null)} aria-label={t('dismissNotice')}>
                  ×
                </button>
              </div>
            </div>
          )}

          {stopAlert && !checkError && (
            <div
              className={`da-error-card${stopAlert.stale ? ' stale' : ''}`}
              role={stopAlert.stale ? 'status' : 'alert'}
              data-testid="runtime-stop-alert"
              data-stale={stopAlert.stale ? 'true' : 'false'}
            >
              <div className="da-error-main">
                <strong>{stopAlert.title}</strong>
                {stopAlert.detail && (
                  <details className="da-error-details">
                    <summary>{t('errorDetailToggle')}</summary>
                    <code>{stopAlert.detail}</code>
                  </details>
                )}
              </div>
              <div className="da-error-actions">
                {stopAlert.kind !== 'budget' && (
                  <button
                    type="button"
                    className="da-pill-btn"
                    disabled={busy || checkingModel}
                    onClick={() => void handleCheckModel()}
                    data-testid="check-model-btn"
                  >
                    {checkingModel ? t('checkingConnection') : t('btnCheckAgain')}
                  </button>
                )}
                <button
                  type="button"
                  className={stopAlert.stale ? 'da-pill-btn' : 'da-pill-btn primary'}
                  disabled={busy}
                  onClick={handleStopAlertAction}
                >
                  {stopAlert.actionLabel}
                </button>
              </div>
            </div>
          )}

          {notice && (
            <div className="notice" role="status">
              <span>{notice}</span>
              <button type="button" onClick={() => setNotice(null)} aria-label={t('dismissNotice')}>×</button>
            </div>
          )}

          <div className="da-canvas-scroll">
            <Routes>
              <Route path="/manuscript/:chapterNum" element={<LegacyManuscriptRedirect />} />
              <Route path="/manuscript" element={<Navigate to="/" replace />} />
              <Route path="/outline" element={<Navigate to="/" replace />} />
              <Route path="/bible" element={<Navigate to="/" replace />} />
              <Route path="/chapters/:chapterNum" element={renderMainCanvas()} />
              <Route path="/" element={renderMainCanvas()} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </div>

          {hasBook && (
            <ComposerDock
              snapshot={snapshot}
              book={book}
              events={events}
              connectionLost={connectionLost}
              scopeChapter={composerScopeChapter}
              onClearScope={() => setComposerScopeChapter(null)}
              stopAfterRevision={stopAfterRevision}
              onOpenWritingSettings={() => openSettings('writing')}
              inputRef={composerInputRef}
            />
          )}
        </main>

        <ReferenceDrawer
          open={drawerOpen}
          sidebarOpen={sidebarOpen}
          onClose={() => setDrawerOpen(false)}
          book={book}
          bible={bible}
          bibleLoading={bibleLoading}
          onRefreshBible={() => void refreshBible()}
          onOpenMap={() => setModal('relmap')}
          snapshot={snapshot}
          chapter={chapter}
          events={events}
          activeTab={drawerTab}
          onTabChange={setDrawerTab}
          techOpen={techOpen}
          onToggleTech={() => setTechOpen((v) => !v)}
          onSelectChapter={openChapter}
        />
      </div>

      {modal === 'relmap' && bible && (
        <RelationshipMap
          bible={bible}
          aiRunning={Boolean(snapshot?.IsRunning)}
          onRefresh={refreshBible}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'settings' && (
        <SettingsModal
          snapshot={snapshot}
          initialTab={settingsTab}
          stopAfterRevision={stopAfterRevision}
          unsyncedChaptersCount={book?.unsyncedChapters?.length ?? 0}
          onStopAfterRevisionChange={handleStopAfterRevisionChange}
          onClose={() => {
            setModal(null)
            refreshProviders()
            window.requestAnimationFrame(() => settingsOpenerRef.current?.focus())
          }}
          onNotice={setNotice}
        />
      )}
      {modal === 'import' && (
        <ImportModal
          event={importEvent}
          hasBook={hasBook}
          onClose={() => setModal(null)}
          onImported={() => void refreshBook()}
        />
      )}
      {modal === 'export' && (
        <ExportModal
          total={totalChapters}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'cocreate' && (
        <CoCreateModal
          stage={coCreateStage}
          onClose={() => setModal(null)}
          onStarted={() => { setModal(null); navigate('/') }}
        />
      )}
    </div>
  )
}

function LegacyManuscriptRedirect() {
  const { chapterNum } = useParams()
  const n = Number(chapterNum)
  return <Navigate to={n > 0 ? `/chapters/${n}` : '/'} replace />
}

function OutliningCanvas({
  snapshot,
  stream,
  primaryAction,
  onPrimaryAction,
}: {
  snapshot: UISnapshot | null
  stream: string
  primaryAction: PrimaryAction
  onPrimaryAction: () => void
}) {
  const { t } = useI18n()
  const phase = snapshot?.Phase || 'init'
  const order = ['init', 'premise', 'outline']
  const currentIdx = Math.max(0, order.indexOf(phase))
  const milestones = [
    { key: 'init', label: t('milestoneInit') },
    { key: 'premise', label: t('milestonePremise') },
    { key: 'outline', label: t('milestoneOutline') },
  ]

  return (
    <div className="reader-view da-outlining-view" data-testid="outlining-canvas">
      <header>
        <span className="eyebrow">{t('outliningTitle').toUpperCase()}</span>
        <h1>{snapshot?.BookTitle || t('defaultStoryTitle')}</h1>
      </header>

      <ol className="da-outline-steps">
        {milestones.map((m, idx) => {
          const state = idx < currentIdx ? 'done' : idx === currentIdx ? 'active' : 'pending'
          return (
            <li key={m.key} className={`da-step ${state}`}>
              <span className="da-step-dot" />
              <span>{m.label}</span>
            </li>
          )
        })}
      </ol>

      {snapshot?.IsRunning ? (
        <div className="da-role-status">
          <span className="da-pulse-dot" />
          <span>{t('roleArchitectWorking')}</span>
        </div>
      ) : (
        <div className="da-role-status paused">
          <span>{t('outliningPausedNote')}</span>
          {primaryAction.kind !== 'none' && (
            <button
              type="button"
              className="da-pill-btn primary"
              disabled={primaryAction.disabled}
              onClick={onPrimaryAction}
            >
              {primaryAction.label}
            </button>
          )}
        </div>
      )}

      {snapshot?.Premise && (
        <section className="da-premise-preview">
          <b>{t('milestonePremise')}</b>
          <div className="da-premise-md">
            <MarkdownText
              text={snapshot.Premise.split('\n').filter((l) => !/^\s*#{1,6}\s*$/.test(l)).join('\n').trim()}
            />
          </div>
        </section>
      )}

      {stream && (
        <section className="da-live-box">
          <div className="da-live-meta">{t('liveModelOutput')}</div>
          <pre className="da-live-stream">{stream}</pre>
        </section>
      )}
    </div>
  )
}

function CreateNovelCanvas({
  prompt,
  setPrompt,
  settings,
  setSettings,
  advanceMode,
  setAdvanceMode,
  busy,
  onSubmit,
  onOpenCoCreate,
  onOpenImport,
}: {
  prompt: string
  setPrompt: (v: string) => void
  settings: WritingSettings | null
  setSettings: (v: WritingSettings | null) => void
  advanceMode: api.AdvanceMode
  setAdvanceMode: (v: api.AdvanceMode) => void
  busy: boolean
  onSubmit: (e: React.FormEvent) => void
  onOpenCoCreate: () => void
  onOpenImport: () => void
}) {
  const { t } = useI18n()
  return (
    <div className="start-screen" data-testid="create-novel-canvas">
      <div className="start-kicker">{t('startKicker')}</div>
      <h1>{t('startTitle1')}<br /><em>{t('startTitle2')}</em></h1>
      <p>{t('startSubtitle')}</p>

      <form className="idea-box" onSubmit={onSubmit}>
        <textarea
          disabled={busy}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={t('ideaPlaceholder')}
          required
        />
        {busy && (
          <div className="da-creating-status" role="status" data-testid="creating-novel-status">
            <span className="da-pulse-dot" />
            <span>{t('creatingNovelStatus')}</span>
          </div>
        )}
        <div className="start-inline-settings">
          <span className="eyebrow">{t('startSettingsLabel')}</span>
          <div className="start-settings-grid">
            <label>
              {t('storyLanguage')}
              <Select
                disabled={busy}
                value={settings?.language || 'auto'}
                options={Object.entries(STORY_LANGUAGES).map(([code, label]) => ({ value: code, label }))}
                onChange={(e) => settings && setSettings({ ...settings, language: e.target.value })}
              />
            </label>
            <label>
              {t('writingStyle')}
              <Select
                disabled={busy}
                value={settings?.style || 'default'}
                options={(settings?.styles?.length ? settings.styles : ['default']).map((styleName) => {
                  const label = styleName === 'default'
                    ? t('ssStyleDefaultName')
                    : styleName === 'fantasy'
                      ? t('ssStyleFantasyName')
                      : styleName === 'romance'
                        ? t('ssStyleRomanceName')
                        : styleName === 'suspense'
                          ? t('ssStyleSuspenseName')
                          : styleName
                  return { value: styleName, label }
                })}
                onChange={(e) => settings && setSettings({ ...settings, style: e.target.value })}
              />
            </label>
            <label>
              {t('chapterAdvancement')}
              <Select
                disabled={busy}
                value={advanceMode}
                options={[
                  { value: 'review', label: t('advanceReviewOpt') },
                  { value: 'auto', label: t('advanceAutoOpt') },
                ]}
                onChange={(e) => setAdvanceMode(e.target.value as api.AdvanceMode)}
              />
            </label>
          </div>
        </div>
        <div className="idea-actions">
          <span>{prompt.length} {t('charactersCount')}</span>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" className="button ghost" onClick={onOpenCoCreate}>
              ✦ {t('coCreateMenuItem')}
            </button>
            <button type="button" className="button ghost" onClick={onOpenImport}>
              ⇧ {t('btnImport')}
            </button>
            <button type="submit" className="button primary" disabled={busy || !prompt.trim()}>
              {busy ? t('btnStartingNovel') : t('btnStartWriting')}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}
