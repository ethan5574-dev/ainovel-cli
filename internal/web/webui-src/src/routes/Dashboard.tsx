import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import * as api from '../api/client'
import { useI18n } from '../i18n/useI18n'
import { MarkdownText } from '../MarkdownText'
import { WritingControls } from './WritingControls'
import type {
  BookSnapshot,
  ChapterDetail,
  CoCreateMessage,
  ModelConfig,
  ModelConfiguration,
  ProviderSnapshot,
} from '../api/types'
import {
  useConnectionStatus,
  useEventLog,
  useImportEvent,
  useSnapshot,
  useStreamBuffer,
} from '../state/sseHooks'

type ModalName = 'settings' | 'import' | 'export' | 'cocreate' | null

export function Dashboard() {
  const { t, lang, setLang } = useI18n()
  const status = useConnectionStatus()
  const snapshot = useSnapshot()
  const events = useEventLog()
  const stream = useStreamBuffer()
  const importEvent = useImportEvent()
  const [book, setBook] = useState<BookSnapshot | null>(null)
  const [chapter, setChapter] = useState<ChapterDetail | null>(null)
  const [selectedChapter, setSelectedChapter] = useState(0)
  const [chapterLoading, setChapterLoading] = useState(false)
  const [view, setView] = useState<'studio' | 'outline' | 'manuscript'>('studio')
  const [modal, setModal] = useState<ModalName>(null)
  const [coCreateStage, setCoCreateStage] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [command, setCommand] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const refreshBook = useCallback(() => api.getBook().then(setBook).catch(() => undefined), [])

  useEffect(() => {
    void refreshBook()
  }, [refreshBook, snapshot?.CompletedCount, snapshot?.TotalChapters, snapshot?.Phase])

  useEffect(() => {
    if (!selectedChapter && book?.chapters.length) {
      const initial = book.chapters.find((item) => item.status === 'completed')?.chapter || book.chapters[0]?.chapter || 1
      setSelectedChapter(initial)
    }
  }, [book, selectedChapter])

  useEffect(() => {
    if (!selectedChapter) return
    let active = true
    setChapterLoading(true)
    api.getChapter(selectedChapter)
      .then((res) => {
        if (active) {
          setChapter(res)
          setChapterLoading(false)
        }
      })
      .catch((err) => {
        if (active) {
          setNotice(messageOf(err))
          setChapterLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [selectedChapter, snapshot?.CompletedCount])

  async function run(action: () => Promise<unknown>, success?: string) {
    setNotice(null)
    setBusy(true)
    try {
      await action()
      if (success) setNotice(success)
    } catch (err) {
      setNotice(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  function openChapter(value: number, targetView: 'manuscript' | 'outline' = 'manuscript') {
    setSelectedChapter(value)
    setView(targetView)
  }

  async function openStageCoCreate() {
    setNotice(null)
    try {
      await api.pauseForCoCreate()
      setCoCreateStage(true)
      setModal('cocreate')
    } catch (err) {
      setNotice(messageOf(err))
    }
  }

  const progress = snapshot?.TotalChapters
    ? Math.min(100, Math.round((snapshot.CompletedCount / snapshot.TotalChapters) * 100))
    : 0

  return (
    <div className="app-shell">
      <header className="topbar">
        <button className="brand" onClick={() => setView('studio')} aria-label="Open studio">
          <span className="brand-mark">A</span>
          <span><strong>AINOVEL</strong><small>{t('brandSubtitle')}</small></span>
        </button>
        <div className="topbar-center">
          <span className={`connection ${status}`}><i />{status === 'open' ? t('connectionOnline') : status}</span>
          {snapshot?.BookTitle && <span className="book-title">{snapshot.BookTitle}</span>}
        </div>
        <div className="top-actions">
          <button
            className="button ghost lang-toggle"
            onClick={() => setLang(lang === 'vi' ? 'en' : 'vi')}
            title={lang === 'vi' ? 'Switch to English' : 'Chuyển sang Tiếng Việt'}
          >
            {lang === 'vi' ? '🇻🇳 VI' : '🇬🇧 EN'}
          </button>
          <button className="button ghost" onClick={() => setModal('import')}>{t('btnImport')}</button>
          <button className="button ghost" onClick={() => setModal('export')} disabled={!snapshot?.CompletedCount}>{t('btnExport')}</button>
          <button className="icon-button" onClick={() => setModal('settings')} aria-label={t('btnSettings')}>⚙</button>
        </div>
      </header>

      <div className="workspace">
        <aside className="left-rail">
          <nav className="main-nav">
            <button className={view === 'studio' ? 'active' : ''} onClick={() => setView('studio')}><span>✦</span>{t('tabStudio')}</button>
            <button className={view === 'outline' ? 'active' : ''} onClick={() => setView('outline')}><span>☰</span>{t('tabOutline')}</button>
            <button className={view === 'manuscript' ? 'active' : ''} onClick={() => setView('manuscript')}><span>▤</span>{t('tabManuscript')}</button>
          </nav>

          <section className="progress-card">
            <div className="eyebrow">{t('bookProgress')}</div>
            <div className="progress-value"><strong>{progress}%</strong><span>{snapshot?.CompletedCount || 0}/{snapshot?.TotalChapters || 0} {t('chapters')}</span></div>
            <div className="progress-track"><i style={{ width: `${progress}%` }} /></div>
            <div className="stat-pair"><span>{formatNumber(snapshot?.TotalWordCount || 0)} {t('words')}</span><span>{snapshot?.Phase || t('notStarted')}</span></div>
          </section>

          <div className="rail-heading"><span>{t('outlineRailHeading')}</span><button onClick={() => void refreshBook()} aria-label={t('refreshOutline')}>↻</button></div>
          <div className="chapter-list">
            {book?.chapters.length ? book.chapters.map((item) => (
              <button key={item.chapter} className={selectedChapter === item.chapter ? 'selected' : ''} onClick={() => openChapter(item.chapter, view === 'outline' ? 'outline' : 'manuscript')}>
                <span className={`chapter-dot ${item.status}`} />
                <span className="chapter-copy"><b>{lang === 'vi' ? 'Chương' : 'Chapter'} {item.chapter}</b><small>{item.title || item.coreEvent || t('plannedChapter')}</small></span>
                {item.wordCount > 0 && <em>{compactNumber(item.wordCount)}</em>}
              </button>
            )) : <p className="empty-rail">{t('emptyOutline')}</p>}
          </div>
        </aside>

        <main className="main-stage">
          {notice && <div className="notice" role="status"><span>{notice}</span><button onClick={() => setNotice(null)}>×</button></div>}
          {view === 'studio' && (
            <StudioView
              snapshot={snapshot}
              stream={stream}
              prompt={prompt}
              setPrompt={setPrompt}
              command={command}
              setCommand={setCommand}
              busy={busy}
              run={run}
              onColdCoCreate={() => { setCoCreateStage(false); setModal('cocreate') }}
              onStageCoCreate={() => void openStageCoCreate()}
            />
          )}
          {view === 'outline' && (
            <OutlineView
              book={book}
              snapshot={snapshot}
              selected={selectedChapter}
              onSelect={(ch) => openChapter(ch, 'manuscript')}
            />
          )}
          {view === 'manuscript' && (
            <ManuscriptView
              book={book}
              chapter={chapter}
              selected={selectedChapter}
              loading={chapterLoading}
              onSelect={(ch) => openChapter(ch, 'manuscript')}
              onChapterUpdated={(updated) => {
                void refreshBook()
                api.getChapter(updated.chapter).then(setChapter).catch(() => undefined)
                setNotice(updated.synced ? t('chapterCommitted') : t('chapterSaved'))
              }}
            />
          )}
        </main>

        <aside className="right-rail">
          <section className="engine-card">
            <div className="section-title"><span>{t('engineHeading')}</span><StatusBadge value={snapshot?.RuntimeState || 'idle'} /></div>
            <dl>
              <div><dt>{t('phase')}</dt><dd>{snapshot?.Phase || '—'}</dd></div>
              <div><dt>{t('flow')}</dt><dd>{snapshot?.Flow || '—'}</dd></div>
              <div><dt>{t('storyLanguage')}</dt><dd>{snapshot?.Language || 'vi'}</dd></div>
              <div><dt>{t('model')}</dt><dd title={snapshot?.ModelName}>{snapshot?.ModelName || '—'}</dd></div>
              <div><dt>{t('cost')}</dt><dd>${(snapshot?.TotalCostUSD || 0).toFixed(3)}</dd></div>
              <div><dt>{t('budget')}</dt><dd>{snapshot?.BudgetLimitUSD ? `$${snapshot.BudgetLimitUSD.toFixed(2)}` : t('unlimited')}</dd></div>
              <div><dt>{t('reasoning')}</dt><dd>{snapshot?.ThinkingLevel || t('modelDefault')}</dd></div>
              <div><dt>{t('inputOutput')}</dt><dd>{compactNumber(snapshot?.TotalInputTokens || 0)} / {compactNumber(snapshot?.TotalOutputTokens || 0)}</dd></div>
              <div><dt>{t('cacheRead')}</dt><dd>{compactNumber(snapshot?.TotalCacheReadTokens || 0)}</dd></div>
            </dl>
          </section>

          <section className="agents-panel">
            <div className="section-title"><span>{t('agentsHeading')}</span><small>{snapshot?.Agents.length || 0} {t('activeRoles')}</small></div>
            <div className="agent-list">
              {snapshot?.Agents.length ? snapshot.Agents.map((agent) => (
                <div className="agent-row" key={agent.Name}>
                  <span className="agent-avatar">{agent.Name.slice(0, 1).toUpperCase()}</span>
                  <span><b>{agent.Name}</b><small>{agent.Summary || agent.State}</small></span>
                  <i className={agent.State.toLowerCase()} />
                </div>
              )) : <p className="empty-small">{t('agentsEmpty')}</p>}
            </div>
          </section>

          <section className="activity-panel">
            <div className="section-title"><span>{t('activityHeading')}</span><small>{t('liveLabel')}</small></div>
            <div className="activity-list">
              {events.slice(-18).reverse().map((event, index) => (
                <div className={`activity-row ${event.Level}`} key={event.ID || `${event.Time}-${index}`}>
                  <time>{formatTime(event.Time)}</time>
                  <span><b>{event.Category}</b>{event.Summary}</span>
                </div>
              ))}
              {!events.length && <p className="empty-small">{t('activityEmpty')}</p>}
            </div>
          </section>
        </aside>
      </div>

      {modal === 'settings' && <SettingsModal onClose={() => setModal(null)} onNotice={setNotice} />}
      {modal === 'import' && <ImportModal event={importEvent} onClose={() => setModal(null)} onImported={refreshBook} />}
      {modal === 'export' && <ExportModal total={snapshot?.TotalChapters || 0} onClose={() => setModal(null)} />}
      {modal === 'cocreate' && (
        <CoCreateModal
          stage={coCreateStage}
          onClose={() => setModal(null)}
          onStarted={() => { setModal(null); setView('studio') }}
        />
      )}
    </div>
  )
}

function StudioView({ snapshot, stream, prompt, setPrompt, command, setCommand, busy, run, onColdCoCreate, onStageCoCreate }: any) {
  const { t } = useI18n()
  const hasBook = Boolean(snapshot?.BookTitle || snapshot?.Phase || snapshot?.IsRunning)
  const running = Boolean(snapshot?.IsRunning)
  const completed = snapshot?.RuntimeState === 'completed' || snapshot?.Phase === 'complete'

  if (!hasBook) {
    return (
      <div className="start-screen">
        <div className="start-kicker">{t('startKicker')}</div>
        <h1>{t('startTitle1')}<br /><em>{t('startTitle2')}</em></h1>
        <p>{t('startSubtitle')}</p>
        <WritingControls snapshot={snapshot} />
        <form className="idea-box" onSubmit={(event) => { event.preventDefault(); void run(() => api.start(prompt)) }}>
          <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder={t('ideaPlaceholder')} required />
          <div><span>{prompt.length} {t('charactersCount')}</span><button className="button primary" disabled={busy || !prompt.trim()}>{t('btnStartWriting')} <b>→</b></button></div>
        </form>
        <button className="cocreate-callout" onClick={onColdCoCreate}><span>✦</span><span><b>{t('coCreateCardTitle')}</b><small>{t('coCreateCardDesc')}</small></span><em>{t('btnOpenCoCreate')}</em></button>
        <label className="brief-upload">{t('loadBriefOutline')}<input type="file" accept=".txt,.md,.markdown" onChange={(event) => { const file = event.target.files?.[0]; if (file) void file.text().then(setPrompt) }} /></label>
      </div>
    )
  }

  return (
    <div className="studio-view">
      <div className="stage-heading">
        <div><span className="eyebrow">{t('currentWorkspace')}</span><h1>{snapshot.BookTitle || t('defaultStoryTitle')}</h1><p>{snapshot.StatusLabel || t('engineReady')}</p></div>
        <button className="button accent" onClick={onStageCoCreate}>{t('btnPlanTogether')}</button>
      </div>

      <div className="now-card">
        <div className="now-index">{String(snapshot.InProgressChapter || snapshot.CurrentChapter || 1).padStart(2, '0')}</div>
        <div><span className="eyebrow">{running ? t('writingNow') : t('nextChapter')}</span><h2>{snapshot.Flow || snapshot.Phase}</h2><p>{snapshot.LastCommitSummary || snapshot.RecoveryLabel || 'Ready for your direction.'}</p></div>
        {running ? <button className="button danger" onClick={() => void run(() => api.abort(), 'Writing paused.')}>{t('btnPause')}</button> : (
          <button className="button primary" onClick={() => void run(() => api.resume())} disabled={busy || completed}>{t('btnResume')}</button>
        )}
      </div>

      <section className="stream-panel">
        <div className="panel-heading"><span><i className={running ? 'pulse' : ''} />{t('liveModelOutput')}</span><small>{stream.length ? `${formatNumber(stream.length)} chars` : t('waitingChars')}</small></div>
        <div className="stream-copy">{stream ? <MarkdownText text={stream} streaming={running} /> : <span className="stream-empty">{t('streamEmpty')}</span>}</div>
      </section>

      <form className="command-box" onSubmit={(event) => {
        event.preventDefault()
        const value = command.trim()
        if (!value) return
        void run(() => running ? api.steer(value) : api.continueIdle(value), running ? 'Direction queued.' : 'Writing resumed.')
        setCommand('')
      }}>
        <textarea value={command} onChange={(event) => setCommand(event.target.value)} placeholder={running ? t('commandPlaceholderRunning') : t('commandPlaceholderIdle')} />
        <div>
          <div className="mode-switch">
            <button type="button" className={snapshot.AdvanceMode === 'auto' ? 'active' : ''} onClick={() => void run(() => api.setReviewMode('auto'))}>{t('modeAuto')}</button>
            <button type="button" className={snapshot.AdvanceMode !== 'auto' ? 'active' : ''} onClick={() => void run(() => api.setReviewMode('review'))}>{t('modeReview')}</button>
          </div>
          <div className="command-actions">
            {snapshot.HasAdvanceHold && <button type="button" className="button ghost" onClick={() => void run(() => api.advanceNext())}>{t('btnApproveNext')}</button>}
            {completed && <button type="button" className="button ghost" onClick={() => void run(() => api.reopen(command))}>{t('btnReopenBook')}</button>}
            <button className="button primary" disabled={!command.trim() || busy}>{running ? t('btnSendDirection') : t('btnContinue')} <b>→</b></button>
          </div>
        </div>
      </form>
    </div>
  )
}

function ManuscriptView({
  book,
  chapter,
  selected,
  loading,
  onSelect,
  onChapterUpdated,
}: {
  book: BookSnapshot | null
  chapter: ChapterDetail | null
  selected: number
  loading: boolean
  onSelect: (n: number) => void
  onChapterUpdated?: (result: { chapter: number; status: string; wordCount: number; synced: boolean }) => void
}) {
  const { t, lang } = useI18n()
  const [tab, setTab] = useState<'content' | 'plan'>('content')
  const [isEditing, setIsEditing] = useState(false)
  const [editContent, setEditContent] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const active = selected || book?.chapters.find((item) => item.status === 'completed')?.chapter || book?.chapters[0]?.chapter || 1

  useEffect(() => {
    setIsEditing(false)
    setSaveError(null)
    setEditContent(chapter?.content || '')
  }, [active, chapter?.content])

  if (!book?.chapters.length) {
    return (
      <div className="empty-page">
        <span>▤</span>
        <h2>{t('noManuscriptTitle')}</h2>
        <p>{t('noManuscriptDesc')}</p>
      </div>
    )
  }
  const item = book.chapters.find((entry) => entry.chapter === active)
  const isLoadedForActive = Boolean(chapter && chapter.chapter === active && !loading)

  function startEdit() {
    setEditContent(chapter?.content || '')
    setSaveError(null)
    setIsEditing(true)
  }

  async function handleSave(commit: boolean, sync: boolean) {
    setSaving(true)
    setSaveError(null)
    try {
      const res = await api.updateChapter(active, editContent, { commit, sync })
      setIsEditing(false)
      onChapterUpdated?.(res)
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const hasContent = Boolean(isLoadedForActive && chapter?.content)
  const displayTab = hasContent ? tab : 'plan'

  return (
    <div className="reader-view">
      <header>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <span className="eyebrow">
              {item?.volume ? `VOLUME ${item.volume} · ARC ${item.arc || 1} · ` : ''}{lang === 'vi' ? 'CHƯƠNG' : 'CHAPTER'} {active}
            </span>
            <h1>{item?.title || chapter?.outline?.title || `${lang === 'vi' ? 'Chương' : 'Chapter'} ${active}`}</h1>
            <p>{chapter?.summary?.summary || item?.summary || item?.coreEvent || chapter?.outline?.core_event}</p>
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginTop: '6px' }}>
            {item?.status && (
              <span className={`status-badge ${item.status === 'completed' ? 'running' : ''}`}>
                <i />{item.status === 'completed' ? t('statusCompleted') : item.status === 'writing' ? t('statusWriting') : t('statusPlanned')}
              </span>
            )}
            {!isEditing && isLoadedForActive && (
              <button className="button ghost edit-chapter-btn" onClick={startEdit}>
                ✎ {t('btnEditChapter')}
              </button>
            )}
          </div>
        </div>

        {hasContent && !isEditing && (
          <div className="reader-tabs">
            <button className={`reader-tab ${displayTab === 'content' ? 'active' : ''}`} onClick={() => setTab('content')}>
              {t('tabProse')}
            </button>
            <button className={`reader-tab ${displayTab === 'plan' ? 'active' : ''}`} onClick={() => setTab('plan')}>
              {t('tabPlan')}
            </button>
          </div>
        )}
      </header>

      {!isLoadedForActive ? (
        <div className="chapter-loading-box">
          <div className="spinner" />
          <span>{t('loadingChapter')} {active}...</span>
        </div>
      ) : isEditing ? (
        <div className="chapter-editor-box">
          <div className="editor-toolbar">
            <span>{t('editingChapterNotice')}</span>
            <div className="editor-stats">
              <span>{formatNumber(editContent.length)} chars</span>
              <span>{formatNumber(editContent.trim() ? editContent.trim().split(/\s+/).length : 0)} {t('wordsCount')}</span>
            </div>
          </div>
          <textarea
            className="chapter-editor-textarea"
            value={editContent}
            onChange={(e) => setEditContent(e.target.value)}
            placeholder="Nhập hoặc chỉnh sửa nội dung chương..."
          />
          {saveError && <p className="form-error" style={{ margin: '8px 16px' }}>{saveError}</p>}
          <div className="editor-actions">
            <button className="button ghost" disabled={saving} onClick={() => setIsEditing(false)}>
              {t('btnCancelEdit')}
            </button>
            <button className="button ghost" disabled={saving} onClick={() => void handleSave(false, false)}>
              {saving ? t('savingChapter') : t('btnSaveDraft')}
            </button>
            <button className="button ghost" disabled={saving} onClick={() => void handleSave(true, false)}>
              {saving ? t('savingChapter') : t('btnSaveCommit')}
            </button>
            <button className="button primary" disabled={saving} onClick={() => void handleSave(true, true)}>
              {saving ? t('savingChapter') : t('btnCommitSync')}
            </button>
          </div>
        </div>
      ) : displayTab === 'content' && chapter?.content ? (
        <article>
          <MarkdownText text={chapter.content} />
        </article>
      ) : (
        <ChapterOutlineCard active={active} item={item} chapter={chapter} hasContent={hasContent} />
      )}

      <footer>
        <button disabled={active <= 1} onClick={() => onSelect(active - 1)}>
          {t('btnPrevChapter')}
        </button>
        <span>
          {item?.wordCount ? `${formatNumber(item.wordCount)} ${t('wordsCount')}` : chapter?.content ? `${formatNumber(chapter.content.length)} chars` : t('statusPlanned')}
        </span>
        <button disabled={active >= book.chapters.length} onClick={() => onSelect(active + 1)}>
          {t('btnNextChapter')}
        </button>
      </footer>
    </div>
  )
}

function ChapterOutlineCard({
  active,
  item,
  chapter,
  hasContent,
}: {
  active: number
  item?: any
  chapter?: ChapterDetail | null
  hasContent: boolean
}) {
  const { t } = useI18n()
  const outline = chapter?.outline
  const summary = chapter?.summary
  const coreEvent = outline?.core_event || item?.coreEvent
  const hook = outline?.hook
  const scenes = outline?.scenes || []
  const characters = summary?.characters || []

  return (
    <div className="chapter-plan-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '8px' }}>
        <h3>{t('outlineDetailOfChapter')} {active}: {item?.title || outline?.title || '—'}</h3>
        {!hasContent && (
          <span style={{ fontSize: '11px', color: '#99532f', background: 'var(--orange-soft)', padding: '4px 10px', borderRadius: '12px', fontWeight: 600 }}>
            {t('unwrittenNotice')}
          </span>
        )}
      </div>

      {coreEvent && (
        <div className="plan-item">
          <b>{t('coreEvent')}</b>
          <p>{coreEvent}</p>
        </div>
      )}

      {hook && (
        <div className="plan-item">
          <b>{t('endHook')}</b>
          <p style={{ color: 'var(--orange)', fontWeight: 500 }}>{hook}</p>
        </div>
      )}

      {scenes.length > 0 && (
        <div className="plan-item">
          <b>{t('plannedScenes')} ({scenes.length} {t('scenesUnit')})</b>
          <ul className="scene-list">
            {scenes.map((scene, idx) => (
              <li key={idx}>
                <span>{t('scenePrefix')} {idx + 1}:</span>
                <div>{scene}</div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {summary?.summary && (
        <div className="plan-item">
          <b>{t('summaryEvent')}</b>
          <p>{summary.summary}</p>
        </div>
      )}

      {characters.length > 0 && (
        <div className="plan-item">
          <b>{t('charactersPresent')}</b>
          <p>{characters.join(', ')}</p>
        </div>
      )}

      {!coreEvent && !hook && scenes.length === 0 && (
        <p style={{ color: 'var(--muted)', fontStyle: 'italic', fontSize: '12px', margin: '14px 0 0' }}>
          {t('skeletonChapterNotice')}
        </p>
      )}
    </div>
  )
}

function OutlineView({
  book,
  snapshot,
  selected,
  onSelect,
}: {
  book: BookSnapshot | null
  snapshot: any
  selected: number
  onSelect: (chapter: number) => void
}) {
  const { t, lang } = useI18n()
  if (!book?.chapters.length) {
    return (
      <div className="empty-page">
        <span>☰</span>
        <h2>{t('noOutlineTitle')}</h2>
        <p>{t('noOutlineDesc')}</p>
      </div>
    )
  }

  const completedCount = snapshot?.CompletedCount || book.chapters.filter((c) => c.status === 'completed').length
  const totalChapters = snapshot?.TotalChapters || book.chapters.length
  const progressPercent = totalChapters ? Math.min(100, Math.round((completedCount / totalChapters) * 100)) : 0

  return (
    <div className="outline-view">
      <div className="outline-hero">
        <span className="eyebrow">{t('workStructure')}</span>
        <h1>{book.name || snapshot?.BookTitle || t('novelOutline')}</h1>
        <p>{book.premise || snapshot?.Synopsis || 'Toàn bộ kế hoạch phân chương và nhịp điệu phát triển cốt truyện.'}</p>
        <div className="outline-stats">
          <span>{t('progressLabel')}: <strong>{progressPercent}%</strong></span>
          <span>{t('chapterCountLabel')}: <strong>{completedCount} / {totalChapters}</strong></span>
          <span>{t('totalWordsLabel')}: <strong>{formatNumber(snapshot?.TotalWordCount || 0)} {t('wordsCount')}</strong></span>
        </div>
      </div>

      <div className="outline-grid">
        {book.chapters.map((item) => (
          <div
            key={item.chapter}
            className={`outline-card ${selected === item.chapter ? 'selected' : ''}`}
            onClick={() => onSelect(item.chapter)}
          >
            <div>
              <div className="outline-card-head">
                <span>{lang === 'vi' ? 'CHƯƠNG' : 'CHAPTER'} {item.chapter}</span>
                <span className={`status-badge ${item.status === 'completed' ? 'running' : ''}`}>
                  <i />{item.status === 'completed' ? t('statusCompleted') : item.status === 'writing' ? t('statusWriting') : t('statusPlanned')}
                </span>
              </div>
              <h3>{item.title || item.coreEvent || `${lang === 'vi' ? 'Chương' : 'Chapter'} ${item.chapter}`}</h3>
              <p>{item.summary || item.coreEvent || t('plannedChapter')}</p>
            </div>
            <div className="outline-card-footer">
              <span>{item.wordCount > 0 ? `${formatNumber(item.wordCount)} ${t('wordsCount')}` : t('notWrittenYet')}</span>
              <em>{item.status === 'completed' ? t('readManuscript') : t('viewOutline')}</em>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function SettingsModal({ onClose, onNotice }: { onClose: () => void; onNotice: (value: string) => void }) {
  const { t } = useI18n()
  const [config, setConfig] = useState<ModelConfiguration | null>(null)
  const [selected, setSelected] = useState('')
  const [provider, setProvider] = useState<ProviderSnapshot | null>(null)
  const [models, setModels] = useState<ModelConfig[]>([])
  const [apiKey, setApiKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { api.getModelConfiguration().then(setConfig).catch((err) => setError(messageOf(err))) }, [])
  useEffect(() => {
    if (!config) return
    const name = selected || config.DefaultProvider
    const found = config.Providers.find((item) => item.Name === name)
    if (!found) return
    setSelected(found?.Name || '')
    setProvider(found ? { ...found } : null)
    setModels(found?.Models.map((model) => ({ ...model })) || [])
    setApiKey('')
  }, [config, selected])

  const draft = () => ({
    provider: provider?.Name || '', type: provider?.Type || '', api: provider?.API || '', baseURL: provider?.BaseURL || '', models,
    apiKeyAction: (apiKey ? 'replace' : 'keep') as 'replace' | 'keep', apiKey, testModel: models[0]?.name || '',
  })

  async function act(task: () => Promise<unknown>, success: string) {
    setSaving(true); setError(null)
    try { await task(); onNotice(success); setConfig(await api.getModelConfiguration()) } catch (err) { setError(messageOf(err)) } finally { setSaving(false) }
  }

  return (
    <Modal title={t('settingsModalTitle')} subtitle={t('settingsModalSubtitle')} onClose={onClose} wide>
      <WritingControls advanced />
      {!config || !provider ? <p>Loading configuration…</p> : <div className="settings-grid">
        <aside>
          {config.Providers.map((item) => <button key={item.Name} className={selected === item.Name ? 'active' : ''} onClick={() => setSelected(item.Name)}><b>{item.Name}</b><small>{item.Models.length} models · {item.HasAPIKey ? item.APIKeyHint : 'no key'}</small></button>)}
          <button className="add-provider" onClick={() => { const next = window.prompt('Provider name'); if (next?.trim()) { setSelected(next.trim()); setProvider({ Name: next.trim(), Type: 'openai', API: '', BaseURL: '', Models: [], HasAPIKey: false, APIKeyHint: '', RequiresAPIKey: false }); setModels([]) } }}>＋ Add provider</button>
        </aside>
        <div className="settings-form">
          <div className="form-row"><label>Provider name<input value={provider.Name} disabled={config.Providers.some((p) => p.Name === provider.Name)} onChange={(e) => setProvider({ ...provider, Name: e.target.value })} /></label><label>Protocol<select value={provider.Type} onChange={(e) => setProvider({ ...provider, Type: e.target.value })}><option value="">Provider default</option><option value="openai">OpenAI compatible</option><option value="anthropic">Anthropic</option><option value="gemini">Gemini</option></select></label></div>
          <label>Base URL<input value={provider.BaseURL} onChange={(e) => setProvider({ ...provider, BaseURL: e.target.value })} placeholder="Leave blank for the official endpoint" /></label>
          <label>OpenAI endpoint<select value={provider.API || 'chat'} onChange={(e) => setProvider({ ...provider, API: e.target.value })}><option value="chat">Chat completions</option><option value="responses">Responses API</option></select></label>
          <label>API key<input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={provider.HasAPIKey ? `Keep current ${provider.APIKeyHint}` : 'Enter a key'} /></label>
          <div className="model-editor"><div className="model-heading"><span>Configured models</span><button onClick={() => setModels([...models, { name: '', context_window: 0 }])}>＋ Add model</button></div>{models.map((model, index) => <div className="model-row" key={index}><input value={model.name} onChange={(e) => setModels(models.map((m, i) => i === index ? { ...m, name: e.target.value } : m))} placeholder="Model ID" /><input type="number" value={model.context_window || ''} onChange={(e) => setModels(models.map((m, i) => i === index ? { ...m, context_window: Number(e.target.value) } : m))} placeholder="Context window" /><button onClick={() => setModels(models.filter((_, i) => i !== index))}>×</button></div>)}</div>
          <div className="default-model"><label>Active model<select value={config.DefaultProvider} onChange={(e) => { const first = config.Providers.find((p) => p.Name === e.target.value)?.Models[0]?.name; if (first) void act(() => api.switchModel(e.target.value, first), 'Default provider switched.') }} disabled={saving}>{config.Providers.map((p) => <option key={p.Name}>{p.Name}</option>)}</select></label><label>Model<select value={config.DefaultModel} onChange={(e) => void act(() => api.switchModel(config.DefaultProvider, e.target.value), 'Default model switched.')} disabled={saving}>{config.Providers.find((p) => p.Name === config.DefaultProvider)?.Models.map((m) => <option key={m.name}>{m.name}</option>)}</select></label></div>
          {error && <p className="form-error">{error}</p>}
          <div className="modal-actions"><button className="button ghost" disabled={saving || !models[0]?.name} onClick={() => void act(() => api.testProvider(draft()), 'Connection test passed.')}>Test connection</button><button className="button primary" disabled={saving || !provider.Name || !models.length} onClick={() => void act(() => api.configureProvider(draft()), 'Provider configuration saved.')}>{saving ? 'Working…' : 'Save changes'}</button></div>
        </div>
      </div>}
    </Modal>
  )
}

function ImportModal({ event, onClose, onImported }: { event: any; onClose: () => void; onImported: () => void }) {
  const { t } = useI18n()
  const [file, setFile] = useState<File | null>(null)
  const [guidance, setGuidance] = useState('')
  const [storyResolution, setStoryResolution] = useState('')
  const [continueAfter, setContinueAfter] = useState(false)
  const [started, setStarted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function submit(eventForm: FormEvent) {
    eventForm.preventDefault(); if (!file) return
    setError(null)
    try { await api.importNovel(file, { guidance, storyResolution, continueAfter }); setStarted(true) } catch (err) { setError(messageOf(err)) }
  }
  async function resume(options: { acceptSegmentation?: boolean; storyResolution?: string }) {
    setError(null)
    try { await api.resumeImport({ ...options, continueAfter }) } catch (err) { setError(messageOf(err)) }
  }
  useEffect(() => { if (event?.stage === 'done') onImported() }, [event?.stage, onImported])
  const percent = event?.total ? Math.round((event.current / event.total) * 100) : 0
  return (
    <Modal title={t('importModalTitle')} subtitle={t('importModalSubtitle')} onClose={onClose}>
      {!started ? (
        <form className="stack-form" onSubmit={submit}>
          <label className="file-drop">
            <input type="file" accept=".txt,text/plain" onChange={(e) => setFile(e.target.files?.[0] || null)} />
            <span>⇧</span>
            <b>{file?.name || t('importModalSubtitle')}</b>
            <small>TXT · up to 64 MB</small>
          </label>
          <label>
            Segmentation guidance
            <textarea value={guidance} onChange={(e) => setGuidance(e.target.value)} placeholder="Optional: Interludes should be treated as standalone chapters…" />
          </label>
          <div className="form-row">
            <label>
              Story status
              <select value={storyResolution} onChange={(e) => setStoryResolution(e.target.value)}>
                <option value="">Let AI decide</option>
                <option value="open">Ongoing / open</option>
                <option value="closed">Finished / closed</option>
              </select>
            </label>
            <label className="check-label">
              <input type="checkbox" checked={continueAfter} onChange={(e) => setContinueAfter(e.target.checked)} />
              Continue writing after import
            </label>
          </div>
          {error && <p className="form-error">{error}</p>}
          <div className="modal-actions">
            <button className="button ghost" type="button" onClick={onClose}>{t('btnCancel')}</button>
            <button className="button primary" disabled={!file}>Start import</button>
          </div>
        </form>
      ) : (
        <div className="import-progress">
          <span className={event?.stage === 'error' ? 'error' : ''}>
            {event?.stage === 'done' ? '✓' : event?.stage === 'error' ? '!' : '↻'}
          </span>
          <h3>{humanStage(event?.stage || 'ingesting')}</h3>
          <p>{event?.error || event?.message || 'Preparing your manuscript…'}</p>
          <div className="progress-track large">
            <i style={{ width: `${event?.stage === 'done' ? 100 : percent}%` }} />
          </div>
          <small>{event?.total ? `${event.current} / ${event.total}` : 'This can take a while for long books.'}</small>
          {error && <p className="form-error">{error}</p>}
          {event?.stage === 'awaiting_confirmation' && (
            <button className="button primary" onClick={() => void resume({ acceptSegmentation: true })}>
              Confirm chapter structure
            </button>
          )}
          {event?.stage === 'awaiting_story_status' && (
            <div className="resume-choices">
              <button className="button ghost" onClick={() => void resume({ storyResolution: 'open' })}>
                Story continues
              </button>
              <button className="button primary" onClick={() => void resume({ storyResolution: 'closed' })}>
                Story is complete
              </button>
            </div>
          )}
          {(event?.stage === 'done' || event?.stage === 'error') && (
            <button className="button primary" onClick={onClose}>{t('btnDone')}</button>
          )}
        </div>
      )}
    </Modal>
  )
}

function ExportModal({ total, onClose }: { total: number; onClose: () => void }) {
  const { t } = useI18n()
  const [format, setFormat] = useState<'txt' | 'epub'>('epub')
  const [from, setFrom] = useState(1)
  const [to, setTo] = useState(total)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return <Modal title={t('exportModalTitle')} subtitle={t('exportModalSubtitle')} onClose={onClose}>
    <div className="format-picker"><button className={format === 'epub' ? 'active' : ''} onClick={() => setFormat('epub')}><span>EPUB</span><b>E-book</b><small>{t('formatEpub')}</small></button><button className={format === 'txt' ? 'active' : ''} onClick={() => setFormat('txt')}><span>TXT</span><b>Plain text</b><small>{t('formatTxt')}</small></button></div>
    <div className="form-row"><label>{t('fromChapter')}<input type="number" min="1" max={total} value={from} onChange={(e) => setFrom(Number(e.target.value))} /></label><label>{t('toChapter')}<input type="number" min="1" max={total} value={to} onChange={(e) => setTo(Number(e.target.value))} /></label></div>
    {error && <p className="form-error">{error}</p>}<div className="modal-actions"><button className="button ghost" onClick={onClose}>{t('btnCancel')}</button><button className="button primary" disabled={busy || from > to} onClick={async () => { setBusy(true); setError(null); try { await api.exportNovel(format, from, to); onClose() } catch (err) { setError(messageOf(err)); setBusy(false) } }}>{busy ? 'Preparing…' : `${t('downloadFormat')} .${format}`}</button></div>
  </Modal>
}

function CoCreateModal({ stage, onClose, onStarted }: { stage: boolean; onClose: () => void; onStarted: () => void }) {
  const { t } = useI18n()
  type ChatMessage = CoCreateMessage & { display?: string }
  const [history, setHistory] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [draft, setDraft] = useState('')
  const [suggestions, setSuggestions] = useState<string[]>([])
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function send(text = input) {
    if (!text.trim() || busy) return
    const next = [...history, { role: 'user', content: text.trim() } as CoCreateMessage]
    setHistory(next); setInput(''); setBusy(true); setError(null)
    try {
      const reply = await api.coCreateRound(next, stage)
      setHistory([...next, { role: 'assistant', content: reply.Raw || reply.Message, display: reply.Message }])
      setDraft(reply.Prompt || draft); setReady(reply.Ready); setSuggestions(reply.Suggestions || [])
    } catch (err) { setError(messageOf(err)) } finally { setBusy(false) }
  }
  async function finish() {
    if (!draft.trim()) return
    setBusy(true); setError(null)
    try { if (stage) await api.resumeFromCoCreate(draft); else await api.start(draft); onStarted() } catch (err) { setError(messageOf(err)); setBusy(false) }
  }
  async function close() { if (stage) await api.cancelCoCreate().catch(() => undefined); onClose() }
  return <Modal title={stage ? t('coCreateModalTitleStage') : t('coCreateModalTitleCold')} subtitle={stage ? t('coCreateModalSubtitleStage') : t('coCreateModalSubtitleCold')} onClose={() => void close()} wide>
    <div className="cocreate-layout"><div className="conversation"><div className="messages">{!history.length && <div className="assistant-intro"><span>✦</span><div><b>{t('coCreateIntroLead')}</b><p>{stage ? t('coCreateIntroStage') : t('coCreateIntroCold')}</p></div></div>}{history.map((message, index) => <div key={index} className={`message ${message.role}`}><small>{message.role === 'user' ? 'You' : 'Co-creator'}</small><p>{message.display || message.content}</p></div>)}{busy && <div className="typing"><i /><i /><i /></div>}</div>{suggestions.length > 0 && <div className="suggestions">{suggestions.map((value) => <button key={value} onClick={() => void send(value)}>{value}</button>)}</div>}<form onSubmit={(e) => { e.preventDefault(); void send() }}><textarea value={input} onChange={(e) => setInput(e.target.value)} placeholder={t('replyToCoCreator')} /><button className="button primary" disabled={!input.trim() || busy}>{t('btnSend')}</button></form></div><aside className="brief-panel"><span className="eyebrow">{t('liveBrief')}</span>{draft ? <pre>{draft}</pre> : <p>Your premise, characters, tone and constraints will be compiled here as you talk.</p>}<div className={`readiness ${ready ? 'ready' : ''}`}><i />{ready ? t('readyForEngine') : t('gatheringDetails')}</div><button className="button primary" disabled={!draft.trim() || busy} onClick={() => void finish()}>{stage ? t('btnApplyStageBrief') : t('btnApplyBrief')}</button></aside></div>{error && <p className="form-error modal-error">{error}</p>}
  </Modal>
}

function Modal({ title, subtitle, onClose, wide, children }: { title: string; subtitle?: string; onClose: () => void; wide?: boolean; children: ReactNode }) {
  return <div className="modal-backdrop" role="presentation"><section className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}><header><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button onClick={onClose} aria-label="Close">×</button></header><div className="modal-body">{children}</div></section></div>
}

function StatusBadge({ value }: { value: string }) { return <span className={`status-badge ${value}`}><i />{value}</span> }
function messageOf(error: unknown) { return error instanceof Error ? error.message : String(error) }
function formatNumber(value: number) { return new Intl.NumberFormat('en-US').format(value) }
function compactNumber(value: number) { return value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value) }
function formatTime(value: string) { const date = new Date(value); return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }
function humanStage(value: string) { return ({ ingesting: 'Reading manuscript', segmenting: 'Detecting chapters', awaiting_confirmation: 'Confirm detected chapters', analyzing: 'Building story memory', synthesizing: 'Reconstructing foundation', awaiting_story_status: 'Is the story complete?', validating: 'Validating structure', publishing: 'Publishing chapters', done: 'Import complete', error: 'Import stopped' } as Record<string, string>)[value] || 'Importing manuscript' }
