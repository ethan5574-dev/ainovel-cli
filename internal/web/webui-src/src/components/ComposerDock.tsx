import { useEffect, useRef, useState, type RefObject } from 'react'
import * as api from '../api/client'
import type { BookSnapshot, HostEvent, UISnapshot } from '../api/types'
import { useI18n } from '../i18n/useI18n'
import { MarkdownText } from '../MarkdownText'
import { formatApiError } from '../utils/apiErrors'
import { formatTime } from '../utils/format'

interface ThreadEntry {
  id: string
  role: 'user' | 'assistant'
  text: string
  time: string
  seq: number
}

function answerKeyOf(ev: HostEvent): string {
  return ev.ID || `${ev.Time}|${(ev.Detail || ev.Summary || '').slice(0, 80)}`
}

export function ComposerDock({
  snapshot,
  book,
  events,
  connectionLost,
  scopeChapter,
  onClearScope,
  stopAfterRevision,
  onOpenWritingSettings,
  inputRef,
}: {
  snapshot: UISnapshot | null
  book: BookSnapshot | null
  events: HostEvent[]
  connectionLost: boolean
  scopeChapter: number | null
  onClearScope: () => void
  stopAfterRevision: boolean
  onOpenWritingSettings: () => void
  inputRef: RefObject<HTMLTextAreaElement | null>
}) {
  const { t, lang } = useI18n()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [threadEntries, setThreadEntries] = useState<ThreadEntry[]>([])
  const [threadOpen, setThreadOpen] = useState(false)
  const seqRef = useRef(0)
  const seenAnswerKeysRef = useRef<Set<string>>(new Set())

  // Append newly arrived ANSWER events in strict arrival order so they ALWAYS appear below
  // the optimistically inserted user question regardless of clock skew or await latency.
  useEffect(() => {
    const newEntries: ThreadEntry[] = []
    for (const ev of events) {
      if (ev.Category !== 'ANSWER') continue
      const body = (ev.Detail || ev.Summary || '').trim()
      if (!body) continue
      const key = answerKeyOf(ev)
      if (seenAnswerKeysRef.current.has(key)) continue
      seenAnswerKeysRef.current.add(key)
      newEntries.push({
        id: key,
        role: 'assistant',
        text: body,
        time: ev.Time,
        seq: ++seqRef.current,
      })
    }
    if (newEntries.length > 0) {
      setThreadEntries((prev) => [...prev, ...newEntries])
      setThreadOpen(true)
    }
  }, [events])

  const isRunning = Boolean(snapshot?.IsRunning)
  const isAutoMode = snapshot?.AdvanceMode === 'auto'
  const blockedBySync =
    !isRunning && ((book?.unsyncedChapters?.length ?? 0) > 0 || Boolean(book?.revisionError))
  const sendDisabled = sending || connectionLost || blockedBySync || !text.trim()

  async function handleSend() {
    const trimmed = text.trim()
    if (!trimmed || sending || connectionLost || blockedBySync) return

    const hasScopePrefix = /^\[(?:Chương|Chapter)\s+\d+\]/i.test(trimmed)
    const payload =
      scopeChapter !== null && !hasScopePrefix
        ? `${lang === 'vi' ? `[Chương ${scopeChapter}] ` : `[Chapter ${scopeChapter}] `}${trimmed}`
        : trimmed

    const now = new Date()
    const tempId = `u-${++seqRef.current}-${now.getTime()}`
    const optimisticEntry: ThreadEntry = {
      id: tempId,
      role: 'user',
      text: payload,
      time: now.toISOString(),
      seq: seqRef.current,
    }

    setThreadEntries((prev) => [...prev, optimisticEntry])
    setSendError(null)
    setThreadOpen(true)
    setSending(true)
    try {
      await api.steer(payload, { stopAfterRevision: isAutoMode ? stopAfterRevision : false })
      setText('')
    } catch (err) {
      // Remove the failed optimistic message and keep the user's typed text intact (N11).
      setThreadEntries((prev) => prev.filter((item) => item.id !== tempId))
      setSendError(formatApiError(err, lang))
      setThreadOpen(true)
    } finally {
      setSending(false)
    }
  }

  const statusText = blockedBySync
    ? t('composerSyncBlockedHint')
    : isRunning
      ? t('composerStatusRunning')
      : t('composerStatusIdle')

  return (
    <div className="da-composer" data-testid="composer-dock">
      {threadOpen && (threadEntries.length > 0 || sendError || sending) && (
        <div className="da-composer-thread" role="region" aria-label={t('composerThreadLabel')}>
          <div className="da-composer-thread-head">
            <span>{t('composerThreadLabel')}</span>
            <button
              type="button"
              className="da-icon-btn sm"
              onClick={() => { setThreadOpen(false); setSendError(null) }}
              aria-label={t('composerCloseThread')}
            >
              ×
            </button>
          </div>
          <div className="da-composer-thread-body">
            {threadEntries.map((entry) => (
              <div className={`da-msg ${entry.role}`} key={entry.id}>
                <div className="da-msg-meta">
                  <b>{entry.role === 'user' ? t('composerYou') : 'AI'}</b>
                  <time>{formatTime(entry.time)}</time>
                </div>
                {entry.role === 'assistant' ? (
                  <div className="da-msg-md"><MarkdownText text={entry.text} /></div>
                ) : (
                  <p>{entry.text}</p>
                )}
              </div>
            ))}
            {sending && (
              <div className="da-msg thinking" role="status" data-testid="composer-thinking">
                <span className="da-pulse-dot" />
                <span>{t('composerAiReading')}</span>
              </div>
            )}
            {sendError && (
              <div className="da-msg error" role="alert" data-testid="composer-error">
                <b>{t('composerSendErrorPrefix')}</b> {sendError}
              </div>
            )}
          </div>
        </div>
      )}

      {scopeChapter !== null && (
        <div className="da-scope-row">
          <span className="da-scope-chip" data-testid="composer-scope-chip">
            {t('composerScopePrefix').replace('{ch}', String(scopeChapter))}
            <button
              type="button"
              onClick={onClearScope}
              aria-label={t('composerClearScope')}
              title={t('composerClearScope')}
            >
              ×
            </button>
          </span>
        </div>
      )}

      <div className="da-composer-inner">
        <textarea
          ref={inputRef}
          className="da-composer-input"
          rows={1}
          disabled={sending}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void handleSend()
            }
          }}
          placeholder={t('composerPlaceholder')}
          aria-label={t('composerPlaceholder')}
          data-testid="composer-input"
        />
        <button
          type="button"
          className="da-pill-btn primary"
          disabled={sendDisabled}
          onClick={() => void handleSend()}
          data-testid="composer-send-btn"
        >
          {sending ? '…' : t('btnSend')}
        </button>
      </div>

      <div className="da-composer-meta">
        <span className={blockedBySync ? 'da-composer-warn' : ''}>{statusText}</span>
        {isAutoMode && (
          <span className="da-after-rev-note" data-testid="after-revision-note">
            {stopAfterRevision ? t('afterRevStatusStop') : t('afterRevStatusContinue')}
            {' · '}
            <button type="button" className="da-link-btn" onClick={onOpenWritingSettings}>
              {t('btnChangeSetting')}
            </button>
          </span>
        )}
      </div>
    </div>
  )
}
