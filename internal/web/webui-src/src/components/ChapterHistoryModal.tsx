import { useEffect, useMemo, useState } from 'react'
import * as api from '../api/client'
import type { ChapterVersion } from '../api/types'
import { useI18n } from '../i18n/useI18n'
import { MarkdownText } from '../MarkdownText'
import { formatApiError } from '../utils/apiErrors'
import { formatNumber } from '../utils/format'
import { diffChapters } from '../utils/textDiff'
import { Modal } from './Modals'

const withoutHeadingMark = (text: string) => text.replace(/^\s*#+\s+/, '')

/** Earlier texts of one chapter: read them, compare with the current text, bring one back. */
export function ChapterHistoryModal({
  chapter,
  current,
  restoreBlocked,
  onRestore,
  onClose,
}: {
  chapter: number
  current: string
  restoreBlocked: boolean
  onRestore: (content: string) => Promise<void>
  onClose: () => void
}) {
  const { t, lang } = useI18n()
  const [versions, setVersions] = useState<ChapterVersion[]>([])
  const [selected, setSelected] = useState('')
  const [loaded, setLoaded] = useState<{ id: string; content: string } | null>(null)
  const [view, setView] = useState<'compare' | 'read'>('compare')
  const [restoring, setRestoring] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    api.getChapterVersions(chapter).then((list) => {
      if (!active) return
      setVersions(list)
      setSelected(list[0]?.id ?? '')
    }).catch((err) => active && setError(formatApiError(err, lang)))
    return () => { active = false }
  }, [chapter, lang])

  useEffect(() => {
    if (!selected) return
    let active = true
    api.getChapterVersion(chapter, selected).then(({ content }) => {
      if (!active) return
      setLoaded({ id: selected, content })
      setError(null)
    }).catch((err) => active && setError(formatApiError(err, lang)))
    return () => { active = false }
  }, [chapter, selected, lang])

  const content = loaded?.id === selected ? loaded.content : null
  const rows = useMemo(() => (content === null ? [] : diffChapters(withoutHeadingMark(content), withoutHeadingMark(current))), [content, current])
  const formatDate = (value: string) =>
    new Date(value).toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US', { dateStyle: 'short', timeStyle: 'short' })

  async function restore() {
    if (content === null) return
    setRestoring(true)
    try {
      await onRestore(content)
      onClose()
    } catch (err) {
      setError(formatApiError(err, lang))
      setRestoring(false)
    }
  }

  return (
    <Modal
      title={t('historyTitle').replace('{ch}', String(chapter))}
      subtitle={t('historySubtitle')}
      onClose={onClose}
      className="history-modal"
    >
      <div className="history-list" role="group" aria-label={t('btnHistory')}>
        {versions.map((version) => (
          <button
            key={version.id}
            type="button"
            aria-pressed={version.id === selected}
            onClick={() => setSelected(version.id)}
          >
            <b>{formatDate(version.savedAt)}</b>
            <span>{formatNumber(version.wordCount)} {t('wordsCount')}</span>
          </button>
        ))}
      </div>

      <div className="history-main">
        <div className="history-bar">
          <div className="mode-switch">
            <button type="button" className={view === 'compare' ? 'active' : ''} onClick={() => setView('compare')}>
              {t('historyCompare')}
            </button>
            <button type="button" className={view === 'read' ? 'active' : ''} onClick={() => setView('read')}>
              {t('historyRead')}
            </button>
          </div>
          {view === 'compare' && (
            <p><del>{t('historyOldOnly')}</del> <ins>{t('historyNewOnly')}</ins></p>
          )}
        </div>

        {error && <p className="form-error">{error}</p>}
        <div className="history-text" tabIndex={0}>
          {content === null ? null : view === 'read' ? (
            <MarkdownText text={content} />
          ) : (
            rows.map((parts, i) => (
              <p key={i}>
                {parts.map((part, j) =>
                  part.kind === 'removed' ? <del key={j}>{part.text}</del>
                    : part.kind === 'added' ? <ins key={j}>{part.text}</ins>
                      : <span key={j}>{part.text}</span>,
                )}
              </p>
            ))
          )}
        </div>

        <div className="history-actions">
          <small>{restoreBlocked ? t('historyRestoreBlocked') : t('historyRestoreHint')}</small>
          <button
            type="button"
            className="button primary"
            disabled={content === null || restoring || restoreBlocked}
            onClick={() => void restore()}
          >
            {restoring ? t('savingChapter') : t('btnRestoreVersion')}
          </button>
        </div>
      </div>
    </Modal>
  )
}
