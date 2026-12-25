import { useEffect, useRef, useState } from 'react'
import * as api from '../api/client'
import type { BookSnapshot, ChapterDetail, UISnapshot, UpdateChapterResult } from '../api/types'
import { ChapterHistoryModal } from '../components/ChapterHistoryModal'
import { ReaderBar } from '../components/ReaderBar'
import { useI18n } from '../i18n/useI18n'
import { MarkdownText } from '../MarkdownText'
import { formatApiError } from '../utils/apiErrors'
import { formatNumber } from '../utils/format'
import type { PrimaryAction } from '../utils/primaryAction'
import { useChapterReader } from '../utils/useChapterReader'

function stripDuplicateHeading(content: string, chapterTitle: string): string {
  const trimmed = content.replace(/^\r?\n+/, '')
  const match = trimmed.match(/^(#{1,2}\s+(.+))(\r?\n+|$)/)
  if (!match) return content
  const headingText = match[2].trim()
  const isChapterNumHeading =
    /^(?:Chương|Chapter)\s+\d+/i.test(headingText) ||
    /^第\s*[0-9零〇一二三四五六七八九十百千两]+\s*章/.test(headingText)
  const matchesTitle = Boolean(
    chapterTitle && headingText.toLowerCase() === chapterTitle.trim().toLowerCase(),
  )
  if (!isChapterNumHeading && !matchesTitle) return content
  return trimmed.slice(match[0].length)
}

export function ManuscriptView({
  book,
  chapter,
  snapshot,
  selected,
  loading,
  stream,
  primaryAction,
  isSyncing,
  onPrimaryAction,
  onRequestSync,
  onOpenExport,
  onReopenBook,
  onSelect,
  onAskAIRevise,
  onDirtyChange,
  onChapterUpdated,
  onNotice,
}: {
  book: BookSnapshot | null
  chapter: ChapterDetail | null
  snapshot: UISnapshot | null
  selected: number
  loading: boolean
  stream?: string
  primaryAction?: PrimaryAction
  isSyncing?: boolean
  onPrimaryAction?: () => void
  onRequestSync?: () => void
  onOpenExport?: () => void
  onReopenBook?: () => void
  onSelect: (n: number) => void
  onAskAIRevise?: (chapterNum: number) => void
  onDirtyChange?: (dirty: boolean) => void
  onChapterUpdated?: (result: UpdateChapterResult) => void
  onNotice?: (message: string) => void
}) {
  const { t, lang } = useI18n()
  const [planOpen, setPlanOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [isEditing, setIsEditing] = useState(false)
  const [editorMode, setEditorMode] = useState<'write' | 'preview'>('write')
  const [editTitle, setEditTitle] = useState('')
  const [editContent, setEditContent] = useState('')
  const [editBaseTitle, setEditBaseTitle] = useState('')
  const [editBaseContent, setEditBaseContent] = useState('')
  const [externalChanged, setExternalChanged] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const active =
    selected ||
    book?.chapters.find((item) => item.status === 'completed')?.chapter ||
    book?.chapters[0]?.chapter ||
    1
  const item = book?.chapters.find((entry) => entry.chapter === active)
  const initialTitle = item?.title || chapter?.outline?.title || ''
  const initialContent = chapter?.content || ''

  const isLoadedForActive = Boolean(chapter && chapter.chapter === active && !loading)
  const isCompleted = item?.status === 'completed' || chapter?.status === 'completed'
  const isRunning = Boolean(snapshot?.IsRunning)
  const isInProgressActive = Boolean(isRunning && snapshot?.InProgressChapter === active)
  const isPendingRewrite = Boolean(snapshot?.PendingRewrites?.includes(active))
  const isBeingRewritten = isInProgressActive && (isCompleted || isPendingRewrite)
  const canEdit = isCompleted && !isBeingRewritten
  const hasContent = Boolean(isLoadedForActive && chapter?.content)
  const isComplete = snapshot?.Phase === 'complete' || snapshot?.RuntimeState === 'completed'

  const canRead = hasContent && isCompleted && !isEditing && !(isInProgressActive && snapshot?.Phase === 'writing')
  const articleRef = useRef<HTMLElement>(null)
  const reader = useChapterReader(
    articleRef,
    `Chương ${active}. ${initialTitle}`,
    canRead ? `${active}\n${initialTitle}\n${initialContent}` : '',
  )

  const isDirty = isEditing && (editContent !== editBaseContent || editTitle !== editBaseTitle)

  useEffect(() => {
    onDirtyChange?.(isDirty)
  }, [isDirty, onDirtyChange])

  // Effect A: only reset editing state when switching to a DIFFERENT chapter number.
  useEffect(() => {
    setHistoryOpen(false)
    setIsEditing(false)
    setEditorMode('write')
    setSaveError(null)
    setExternalChanged(false)
    onDirtyChange?.(false)
  }, [active, onDirtyChange])

  // Effect B: handle background chapter reloads without closing the editor or losing typed text.
  useEffect(() => {
    if (chapter?.chapter !== active) return
    const latestContent = chapter?.content || ''
    if (!isEditing) {
      setEditContent(latestContent)
      setEditTitle(initialTitle)
      setEditBaseContent(latestContent)
      setEditBaseTitle(initialTitle)
      setExternalChanged(false)
      return
    }
    if (latestContent !== editBaseContent || initialTitle !== editBaseTitle) {
      setExternalChanged(true)
    }
  }, [active, chapter?.chapter, chapter?.content, initialTitle, isEditing, editBaseContent, editBaseTitle])

  // Default plan fold: closed for completed chapters with prose, open for unwritten chapters.
  useEffect(() => {
    if (!isLoadedForActive) return
    setPlanOpen(!hasContent)
  }, [active, isLoadedForActive, hasContent])

  if (!book?.chapters.length) {
    return (
      <div className="empty-page">
        <span>▤</span>
        <h2>{t('noManuscriptTitle')}</h2>
        <p>{t('noManuscriptDesc')}</p>
      </div>
    )
  }

  const activeAgent = snapshot?.Agents?.find((a) => a.State?.toLowerCase() === 'working')
  const agentName = (activeAgent?.Name || '').toLowerCase()
  const isWriterWorking = agentName.includes('writer')
  const isNonWriterWorking = Boolean(activeAgent && !isWriterWorking)
  const roleStatusText = (() => {
    if (agentName.includes('editor') || agentName.includes('reviewer')) return t('roleEditorWorking')
    if (agentName.includes('architect')) return t('roleArchitectWorking')
    if (agentName.includes('arbiter')) return t('roleArbiterWorking')
    return t('roleDefaultWorking')
  })()
  const shortRoleStatusText = (() => {
    if (agentName.includes('editor') || agentName.includes('reviewer')) return t('roleEditorWorkingShort')
    if (agentName.includes('architect')) return t('roleArchitectWorkingShort')
    if (agentName.includes('arbiter')) return t('roleArbiterWorkingShort')
    return t('roleDefaultWorking')
  })()

  function startEdit() {
    setEditTitle(initialTitle)
    setEditContent(initialContent)
    setEditBaseTitle(initialTitle)
    setEditBaseContent(initialContent)
    setExternalChanged(false)
    setEditorMode('write')
    setSaveError(null)
    setIsEditing(true)
  }

  function reloadExternalVersion() {
    if (isDirty && !window.confirm(t('unsavedChangesConfirm'))) return
    setEditTitle(initialTitle)
    setEditContent(initialContent)
    setEditBaseTitle(initialTitle)
    setEditBaseContent(initialContent)
    setExternalChanged(false)
  }

  function cancelEdit() {
    if (isDirty && !window.confirm(t('unsavedChangesConfirm'))) return
    setIsEditing(false)
    setExternalChanged(false)
    setSaveError(null)
  }

  async function handleSave(triggerSync: boolean) {
    if (externalChanged && !window.confirm(t('externalOverwriteConfirm'))) return
    setSaving(true)
    setSaveError(null)
    try {
      // Save immediately to disk without waiting on AI sync (N6).
      const res = await api.updateChapter(active, editContent, {
        title: editTitle.trim() || undefined,
        commit: true,
        sync: false,
      })
      setEditBaseContent(editContent)
      setEditBaseTitle(editTitle)
      setExternalChanged(false)
      setIsEditing(false)
      onDirtyChange?.(false)
      onChapterUpdated?.(res)
      if (triggerSync && !isRunning) {
        onRequestSync?.()
      } else {
        onNotice?.(t('chapterSaved'))
      }
    } catch (err) {
      setSaveError(formatApiError(err, lang))
    } finally {
      setSaving(false)
    }
  }

  async function restoreVersion(content: string) {
    onChapterUpdated?.(await api.updateChapter(active, content, { commit: true, sync: false }))
    onNotice?.(t('historyRestored'))
  }

  const lastChapterNum = book.chapters[book.chapters.length - 1]?.chapter || active
  const showCompleteCard = isComplete && active === lastChapterNum
  const reopenBlocked = Boolean(book.revisionError) || (book.unsyncedChapters?.length ?? 0) > 0

  return (
    <div className="reader-view">
      {isRunning && snapshot?.Phase === 'writing' && (
        isNonWriterWorking ? (
          <div className="da-live-jump da-role-jump" data-testid="live-role-strip">
            <span className="da-pulse-dot" />
            <span>{shortRoleStatusText}</span>
          </div>
        ) : (snapshot.InProgressChapter || 0) > 0 && snapshot.InProgressChapter !== active ? (
          <div className="da-live-jump">
            <span className="da-pulse-dot" />
            <button type="button" onClick={() => onSelect(snapshot.InProgressChapter)}>
              {t('liveJumpLabel').replace('{ch}', String(snapshot.InProgressChapter))}
            </button>
          </div>
        ) : null
      )}

      {primaryAction?.kind === 'approve-next' && (
        <div className="da-approval-strip" data-testid="approval-strip">
          <div>
            <strong>
              {t('approveStripTitle').replace('{prev}', String(Math.max(1, (primaryAction.chapter || 2) - 1)))}
            </strong>
            <p>
              {t('approveStripDesc').replace('{next}', String(primaryAction.chapter || 2))}
            </p>
          </div>
          <div className="da-approval-actions">
            {isCompleted && (
              <button type="button" className="button ghost" onClick={() => onAskAIRevise?.(active)}>
                {t('btnRequestRevision')}
              </button>
            )}
            <button
              type="button"
              className="button primary"
              disabled={primaryAction.disabled}
              onClick={() => onPrimaryAction?.()}
            >
              {primaryAction.label}
            </button>
          </div>
        </div>
      )}

      {(isBeingRewritten || (!isRunning && isPendingRewrite)) && (
        <div className="da-rewrite-banner" data-testid="rewrite-banner">
          <strong>
            {(isBeingRewritten ? t('rewritingBannerTitle') : t('needsRewriteBannerTitle')).replace(
              '{ch}',
              String(active),
            )}
          </strong>
          {snapshot?.RewriteReason && <p>{snapshot.RewriteReason}</p>}
        </div>
      )}

      <header>
        <div className="da-doc-head-row">
          <div>
            <span className="eyebrow">
              {item?.volume ? `${t('volumeLabel').toUpperCase()} ${item.volume} · ${t('arcLabel').toUpperCase()} ${item.arc || 1} · ` : ''}
              {lang === 'vi' ? 'CHƯƠNG' : 'CHAPTER'} {active}
            </span>
            <h1>{initialTitle || `${lang === 'vi' ? 'Chương' : 'Chapter'} ${active}`}</h1>
          </div>

          <div className="da-doc-actions">
            {item?.status && (
              <span className={`status-badge ${item.status === 'completed' ? 'running' : ''}`}>
                <i />
                {item.status === 'completed' ? t('statusCompleted') : item.status === 'writing' ? t('statusWriting') : t('statusPlanned')}
              </span>
            )}
            {canRead && (
              <button type="button" className="button ghost edit-chapter-btn" onClick={reader.toggle} disabled={reader.phase === 'installing'}>
                {reader.phase === 'playing' || reader.phase === 'waiting'
                  ? `❚❚ ${t('btnReadPause')}`
                  : `▶\uFE0E ${reader.phase === 'paused' ? t('btnReadResume') : t('btnRead')}`}
              </button>
            )}
            {!isEditing && isLoadedForActive && (
              <button
                type="button"
                className={`button ghost edit-chapter-btn ${planOpen ? 'active' : ''}`}
                aria-expanded={planOpen}
                onClick={() => setPlanOpen((v) => !v)}
              >
                {t('btnChapterPlan')}
              </button>
            )}
            {!isEditing && isLoadedForActive && isCompleted && (
              <button type="button" className="button ghost edit-chapter-btn" onClick={() => onAskAIRevise?.(active)}>
                ✦ {t('btnAskAIRevise')}
              </button>
            )}
            {!isEditing && isLoadedForActive && canEdit && (
              <button type="button" className="button ghost edit-chapter-btn" onClick={startEdit}>
                ✎ {t('btnEditChapter')}
              </button>
            )}
            {!isEditing && isLoadedForActive && isCompleted && Boolean(chapter?.versions) && (
              <button type="button" className="button ghost edit-chapter-btn" onClick={() => setHistoryOpen(true)}>
                {t('btnHistory')} ({chapter?.versions})
              </button>
            )}
          </div>
        </div>

        {planOpen && !isEditing && isLoadedForActive && (
          <div className="da-plan-fold" data-testid="chapter-plan-fold">
            <ChapterOutlineCard active={active} item={item} chapter={chapter} hasContent={hasContent} />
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
            <div className="mode-switch">
              <button type="button" className={editorMode === 'write' ? 'active' : ''} onClick={() => setEditorMode('write')}>
                {t('editorTabWrite')}
              </button>
              <button type="button" className={editorMode === 'preview' ? 'active' : ''} onClick={() => setEditorMode('preview')}>
                {t('editorTabPreview')}
              </button>
            </div>
            <div className="editor-stats">
              <span>{formatNumber(editContent.length)} {t('wordsCount')}</span>
            </div>
          </div>

          <div className="editor-title-row">
            <label>
              <span>{t('editTitleLabel')}</span>
              <input
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                placeholder={t('editTitlePlaceholder')}
              />
            </label>
          </div>

          {externalChanged && (
            <div className="da-external-banner" role="alert" data-testid="external-change-banner">
              <span>{t('externalChangedBanner')}</span>
              <button type="button" className="da-pill-btn warn" onClick={reloadExternalVersion}>
                {t('btnReloadExternal')}
              </button>
            </div>
          )}

          {editorMode === 'write' ? (
            <textarea
              className="chapter-editor-textarea"
              value={editContent}
              onChange={(e) => setEditContent(e.target.value)}
              placeholder="..."
            />
          ) : (
            <div className="editor-preview-pane">
              <MarkdownText text={editContent} />
            </div>
          )}

          {saveError && <p className="form-error" style={{ margin: '8px 16px' }}>{saveError}</p>}

          <div className="editor-actions da-editor-actions">
            <small className="da-editor-hint">
              {isRunning ? t('syncPausedOnlyHint') : t('saveOnlyHint')}
            </small>
            <div className="da-editor-btns">
              <button type="button" className="button ghost" disabled={saving} onClick={cancelEdit}>
                {t('btnCancelEdit')}
              </button>
              <button
                type="button"
                className={isRunning ? 'button primary' : 'button ghost'}
                disabled={saving}
                onClick={() => void handleSave(false)}
              >
                {saving ? t('savingChapter') : t('btnOnlySave')}
              </button>
              {!isRunning && (
                <button
                  type="button"
                  className="button primary"
                  disabled={saving || Boolean(isSyncing)}
                  onClick={() => void handleSave(true)}
                >
                  {saving ? t('savingChapter') : t('btnSaveAndSync')}
                </button>
              )}
            </div>
          </div>
        </div>
      ) : isInProgressActive && snapshot?.Phase === 'writing' ? (
        isWriterWorking || (Boolean(stream) && !activeAgent) ? (
          <article className="da-live-article" data-testid="live-writer-stream">
            <div className="da-live-role-bar">
              <span className="da-pulse-dot" />
              <span>{t('roleWriter')} · {lang === 'vi' ? 'Chương' : 'Chapter'} {active}</span>
            </div>
            {stream ? (
              <div className="da-live-prose">
                <MarkdownText text={stream} />
                <span className="da-stream-cursor" aria-hidden="true" />
              </div>
            ) : (
              <p className="muted-copy">{t('streamEmpty')}</p>
            )}
          </article>
        ) : (
          <div className="da-role-status-card" data-testid="live-nonwriter-status">
            <span className="da-pulse-dot" />
            <span>{roleStatusText}</span>
          </div>
        )
      ) : hasContent && chapter?.content ? (
        <article ref={articleRef} className={reader.phase === 'playing' || reader.phase === 'paused' ? 'is-listening' : undefined}>
          <MarkdownText text={stripDuplicateHeading(chapter.content, initialTitle)} />
        </article>
      ) : (
        <p className="muted-copy" style={{ marginTop: 12 }}>
          {t('chapterNotWrittenDesc')}
        </p>
      )}

      {showCompleteCard && !isEditing && (
        <section className="da-complete-card" data-testid="complete-card">
          <div>
            <strong>{t('completeBannerTitle')}</strong>
            <p>
              {t('completeBannerDesc')
                .replace('{chapters}', String(snapshot?.CompletedCount || book.chapters.filter((c) => c.status === 'completed').length))
                .replace('{chars}', formatNumber(snapshot?.TotalWordCount || 0))}
            </p>
          </div>
          <div className="da-complete-actions">
            <button type="button" className="da-pill-btn primary" onClick={() => onOpenExport?.()}>
              ⇩ {t('btnExport')}
            </button>
            <button
              type="button"
              className="da-pill-btn"
              disabled={reopenBlocked}
              title={reopenBlocked ? t('reopenNeedsSyncHint') : undefined}
              onClick={() => onReopenBook?.()}
            >
              ↺ {t('reopenMenuItem')}
            </button>
          </div>
        </section>
      )}

      <footer>
        <button disabled={active <= 1} onClick={() => onSelect(active - 1)}>
          {t('btnPrevChapter')}
        </button>
        <span>
          {item?.wordCount
            ? `${formatNumber(item.wordCount)} ${t('wordsCount')}`
            : chapter?.content
              ? `${formatNumber(chapter.content.length)} ${t('wordsCount')}`
              : t('statusPlanned')}
        </span>
        <button disabled={active >= book.chapters.length} onClick={() => onSelect(active + 1)}>
          {t('btnNextChapter')}
        </button>
      </footer>
      <ReaderBar reader={reader} />
      {historyOpen && (
        <ChapterHistoryModal
          chapter={active}
          current={initialContent}
          restoreBlocked={!canEdit}
          onRestore={restoreVersion}
          onClose={() => setHistoryOpen(false)}
        />
      )}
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
  item?: { title?: string; coreEvent?: string; summary?: string }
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
  const summaryText = summary?.summary || item?.summary

  return (
    <div className="chapter-plan-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
        <h3>{t('outlineDetailOfChapter')} {active}: {item?.title || outline?.title || '—'}</h3>
        {!hasContent && (
          <span className="badge-pill accent">{t('unwrittenNotice')}</span>
        )}
      </div>

      {summaryText && (
        <div className="plan-item">
          <b>{t('summaryEvent')}</b>
          <p>{summaryText}</p>
        </div>
      )}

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

      {characters.length > 0 && (
        <div className="plan-item">
          <b>{t('charactersPresent')}</b>
          <p>{characters.join(', ')}</p>
        </div>
      )}

      {!summaryText && !coreEvent && !hook && scenes.length === 0 && (
        <p style={{ color: 'var(--muted)', fontStyle: 'italic', fontSize: '12px', margin: '10px 0 0' }}>
          {t('skeletonChapterNotice')}
        </p>
      )}
    </div>
  )
}
