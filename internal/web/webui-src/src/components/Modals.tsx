import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import * as api from '../api/client'
import type { CoCreateMessage, ImportEvent } from '../api/types'
import { useI18n } from '../i18n/useI18n'
import { formatApiError } from '../utils/apiErrors'
import { Select } from './Select'

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.offsetParent !== null || el === document.activeElement,
  )
}

export function Modal({
  title,
  subtitle,
  onClose,
  wide,
  className,
  children,
}: {
  title: string
  subtitle?: string
  onClose: () => void
  wide?: boolean
  className?: string
  children: ReactNode
}) {
  const { lang } = useI18n()
  const dialogRef = useRef<HTMLElement>(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose }, [onClose])

  useEffect(() => {
    const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const dialog = dialogRef.current
    if (dialog) {
      const focusables = getFocusableElements(dialog)
      if (focusables.length > 0) {
        focusables[0].focus()
      } else {
        dialog.focus()
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return
        e.stopPropagation()
        onCloseRef.current()
        return
      }
      if (e.key === 'Tab' && dialog) {
        // Trap inside innermost active alertdialog if one is open inside this modal.
        const innerAlert = dialog.querySelector<HTMLElement>('[role="alertdialog"]')
        const scope = innerAlert || dialog
        const focusables = getFocusableElements(scope)
        if (focusables.length === 0) {
          e.preventDefault()
          scope.focus()
          return
        }
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        const active = document.activeElement as HTMLElement | null
        if (!active || !scope.contains(active)) {
          e.preventDefault()
          ;(e.shiftKey ? last : first).focus()
        } else if (e.shiftKey && active === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && active === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      if (prevFocus && document.contains(prevFocus)) {
        prevFocus.focus()
      }
    }
  }, [])

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <section
        ref={dialogRef}
        tabIndex={-1}
        className={`modal ${wide ? 'wide' : ''} ${className || ''}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label={lang === 'vi' ? 'Đóng' : 'Close'}>×</button>
        </header>
        <div className="modal-body">{children}</div>
      </section>
    </div>
  )
}

export function ImportModal({
  event,
  hasBook = false,
  onClose,
  onImported,
}: {
  event: ImportEvent | null
  hasBook?: boolean
  onClose: () => void
  onImported: () => void
}) {
  const { t, lang } = useI18n()
  const [file, setFile] = useState<File | null>(null)
  const [guidance, setGuidance] = useState('')
  const [storyResolution, setStoryResolution] = useState('')
  const [continueAfter, setContinueAfter] = useState(false)
  const [started, setStarted] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(eventForm: FormEvent) {
    eventForm.preventDefault()
    if (!file) return
    setError(null)
    try {
      if (!hasBook) {
        await api.setReviewMode('review')
      }
      await api.importNovel(file, { guidance, storyResolution, continueAfter })
      setStarted(true)
    } catch (err) {
      setError(formatApiError(err, lang))
    }
  }

  async function resume(options: { acceptSegmentation?: boolean; storyResolution?: string }) {
    setError(null)
    try {
      await api.resumeImport({ ...options, continueAfter })
    } catch (err) {
      setError(formatApiError(err, lang))
    }
  }

  useEffect(() => {
    if (event?.stage === 'done') onImported()
  }, [event?.stage, onImported])

  const percent = event?.total ? Math.round((event.current / event.total) * 100) : 0

  return (
    <Modal title={t('importModalTitle')} subtitle={t('importModalSubtitle')} onClose={onClose}>
      {!started ? (
        <form className="stack-form" onSubmit={(e) => void submit(e)}>
          <label className="file-drop">
            <input type="file" accept=".txt,text/plain" onChange={(e) => setFile(e.target.files?.[0] || null)} />
            <span>⇧</span>
            <b>{file?.name || t('importModalSubtitle')}</b>
            <small>TXT · up to 64 MB</small>
          </label>
          <label>
            {t('importGuidanceLabel')}
            <textarea
              value={guidance}
              onChange={(e) => setGuidance(e.target.value)}
              placeholder={t('importGuidancePlaceholder')}
            />
          </label>
          <div className="form-row">
            <label>
              {t('importStoryStatusLabel')}
              <Select
                value={storyResolution}
                onChange={(e) => setStoryResolution(e.target.value)}
                options={[
                  { value: '', label: t('importStatusAuto') },
                  { value: 'open', label: t('importStatusOpen') },
                  { value: 'closed', label: t('importStatusClosed') },
                ]}
              />
            </label>
            <label className="check-label">
              <input type="checkbox" checked={continueAfter} onChange={(e) => setContinueAfter(e.target.checked)} />
              {t('importContinueAfter')}
            </label>
          </div>
          {error && <p className="form-error">{error}</p>}
          <div className="modal-actions">
            <button className="button ghost" type="button" onClick={onClose}>{t('btnCancel')}</button>
            <button className="button primary" disabled={!file}>{t('importStartBtn')}</button>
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
              {t('importConfirmStructure')}
            </button>
          )}
          {event?.stage === 'awaiting_story_status' && (
            <div className="resume-choices">
              <button className="button ghost" onClick={() => void resume({ storyResolution: 'open' })}>
                {t('importStoryContinues')}
              </button>
              <button className="button primary" onClick={() => void resume({ storyResolution: 'closed' })}>
                {t('importStoryComplete')}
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

export function ExportModal({ total, onClose }: { total: number; onClose: () => void }) {
  const { t, lang } = useI18n()
  const [format, setFormat] = useState<'txt' | 'epub'>('epub')
  const [from, setFrom] = useState(1)
  const [to, setTo] = useState(total)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  return (
    <Modal title={t('exportModalTitle')} subtitle={t('exportModalSubtitle')} onClose={onClose}>
      <div className="format-picker">
        <button type="button" className={format === 'epub' ? 'active' : ''} onClick={() => setFormat('epub')}>
          <span>EPUB</span><b>E-book</b><small>{t('formatEpub')}</small>
        </button>
        <button type="button" className={format === 'txt' ? 'active' : ''} onClick={() => setFormat('txt')}>
          <span>TXT</span><b>Plain text</b><small>{t('formatTxt')}</small>
        </button>
      </div>
      <div className="form-row">
        <label>
          {t('fromChapter')}
          <input type="number" min="1" max={total} value={from} onChange={(e) => setFrom(Number(e.target.value))} />
        </label>
        <label>
          {t('toChapter')}
          <input type="number" min="1" max={total} value={to} onChange={(e) => setTo(Number(e.target.value))} />
        </label>
      </div>
      {error && <p className="form-error">{error}</p>}
      <div className="modal-actions">
        <button type="button" className="button ghost" onClick={onClose}>{t('btnCancel')}</button>
        <button
          type="button"
          className="button primary"
          disabled={busy || from > to}
          onClick={async () => {
            setBusy(true)
            setError(null)
            try {
              await api.exportNovel(format, from, to)
              onClose()
            } catch (err) {
              setError(formatApiError(err, lang))
              setBusy(false)
            }
          }}
        >
          {busy ? '…' : `${t('downloadFormat')} .${format}`}
        </button>
      </div>
    </Modal>
  )
}

export function CoCreateModal({
  stage,
  onClose,
  onStarted,
}: {
  stage: boolean
  onClose: () => void
  onStarted: () => void
}) {
  const { t, lang } = useI18n()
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
    setHistory(next)
    setInput('')
    setBusy(true)
    setError(null)
    try {
      const reply = await api.coCreateRound(next, stage)
      setHistory([...next, { role: 'assistant', content: reply.Raw || reply.Message, display: reply.Message }])
      setDraft(reply.Prompt || draft)
      setReady(reply.Ready)
      setSuggestions(reply.Suggestions || [])
    } catch (err) {
      setError(formatApiError(err, lang))
    } finally {
      setBusy(false)
    }
  }

  async function finish() {
    if (!draft.trim()) return
    setBusy(true)
    setError(null)
    try {
      if (stage) await api.resumeFromCoCreate(draft)
      else {
        await api.setReviewMode('review')
        await api.start(draft)
      }
      onStarted()
    } catch (err) {
      setError(formatApiError(err, lang))
      setBusy(false)
    }
  }

  async function close() {
    if (stage) await api.cancelCoCreate().catch(() => undefined)
    onClose()
  }

  return (
    <Modal
      title={stage ? t('coCreateModalTitleStage') : t('coCreateModalTitleCold')}
      subtitle={stage ? t('coCreateModalSubtitleStage') : t('coCreateModalSubtitleCold')}
      onClose={() => void close()}
      wide
    >
      <div className="cocreate-layout">
        <div className="conversation">
          <div className="messages">
            {!history.length && (
              <div className="assistant-intro">
                <span>✦</span>
                <div>
                  <b>{t('coCreateIntroLead')}</b>
                  <p>{stage ? t('coCreateIntroStage') : t('coCreateIntroCold')}</p>
                </div>
              </div>
            )}
            {history.map((message, index) => (
              <div key={index} className={`message ${message.role}`}>
                <small>{message.role === 'user' ? 'You' : 'Co-creator'}</small>
                <p>{message.display || message.content}</p>
              </div>
            ))}
            {busy && <div className="typing"><i /><i /><i /></div>}
          </div>
          {suggestions.length > 0 && (
            <div className="suggestions">
              {suggestions.map((value) => (
                <button type="button" key={value} onClick={() => void send(value)}>{value}</button>
              ))}
            </div>
          )}
          <form onSubmit={(e) => { e.preventDefault(); void send() }}>
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void send()
                }
              }}
              placeholder={t('replyToCoCreator')}
            />
            <button className="button primary" disabled={!input.trim() || busy}>{t('btnSend')}</button>
          </form>
        </div>
        <aside className="brief-panel">
          <span className="eyebrow">{t('liveBrief')}</span>
          <textarea
            className="brief-editor"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t('editableBriefHint')}
          />
          <div className={`readiness ${ready ? 'ready' : ''}`}>
            <i />
            {ready ? t('readyForEngine') : t('gatheringDetails')}
          </div>
          <button type="button" className="button primary" disabled={!draft.trim() || busy} onClick={() => void finish()}>
            {stage ? t('btnApplyStageBrief') : t('btnApplyBrief')}
          </button>
        </aside>
      </div>
      {error && <p className="form-error modal-error">{error}</p>}
    </Modal>
  )
}

function humanStage(value: string) {
  return (
    {
      ingesting: 'Reading manuscript',
      segmenting: 'Detecting chapters',
      awaiting_confirmation: 'Confirm detected chapters',
      analyzing: 'Building story memory',
      synthesizing: 'Reconstructing foundation',
      awaiting_story_status: 'Is the story complete?',
      validating: 'Validating structure',
      publishing: 'Publishing chapters',
      done: 'Import complete',
      error: 'Import stopped',
    } as Record<string, string>
  )[value] || 'Importing manuscript'
}
