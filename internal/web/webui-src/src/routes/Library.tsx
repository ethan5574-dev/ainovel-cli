import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import * as api from '../api/client'
import type { LibraryBook, LibrarySnapshot } from '../api/types'
import { Modal } from '../components/Modals'
import { useI18n } from '../i18n/useI18n'
import { formatApiError } from '../utils/apiErrors'
import { compactNumber } from '../utils/format'

type PendingAction = { kind: 'open' | 'new' | 'trash'; book?: LibraryBook }

const SEARCH_THRESHOLD = 6

// Vietnamese readers often type without diacritics: "ben vang" must find "Bến Vắng".
function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase()
}

function matches(book: LibraryBook, query: string): boolean {
  return plain(`${book.title} ${book.synopsis}`).includes(plain(query.trim()))
}

export function Library() {
  const { t, lang } = useI18n()
  const navigate = useNavigate()
  const [library, setLibrary] = useState<LibrarySnapshot | null>(null)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<PendingAction | null>(null)

  const refresh = useCallback(
    () => api.getLibrary().then(setLibrary).catch((err) => setError(formatApiError(err, lang))),
    [lang],
  )
  useEffect(() => { void refresh() }, [refresh])

  const current = library?.books.find((b) => b.current)
  const titleOf = (book?: LibraryBook) => book?.title || t('libUntitled')

  // Every piece of page state belongs to one book, so switching always ends in a full reload.
  async function switchBook(action: () => Promise<unknown>) {
    setConfirm(null)
    setError(null)
    setBusy(true)
    try {
      await action()
      window.location.assign('/')
    } catch (err) {
      setError(formatApiError(err, lang))
      setBusy(false)
      void refresh()
    }
  }

  async function changeShelf(action: () => Promise<unknown>) {
    setConfirm(null)
    setError(null)
    setBusy(true)
    try {
      await action()
      await refresh()
    } catch (err) {
      setError(formatApiError(err, lang))
    } finally {
      setBusy(false)
    }
  }

  function openBook(book: LibraryBook) {
    if (book.current) navigate('/')
    else if (current?.running) setConfirm({ kind: 'open', book })
    else void switchBook(() => api.openBook(book.id))
  }

  function newBook() {
    if (current?.running) setConfirm({ kind: 'new' })
    else void switchBook(() => api.newBook())
  }

  function runConfirmed() {
    const book = confirm?.book
    if (confirm?.kind === 'new') void switchBook(() => api.newBook(true))
    else if (confirm?.kind === 'open' && book) void switchBook(() => api.openBook(book.id, true))
    else if (confirm?.kind === 'trash' && book) void changeShelf(() => api.trashBook(book.id))
  }

  function statusOf(book: LibraryBook): { label: string; tone: string } {
    if (book.running) return { label: t('libStatusRunning'), tone: 'running' }
    if (book.phase === 'complete') return { label: t('libStatusComplete'), tone: 'done' }
    if (book.pendingRewrites > 0) {
      return { label: t('libStatusRewrites').replace('{count}', String(book.pendingRewrites)), tone: 'warn' }
    }
    if (book.phase === 'writing') return { label: t('libStatusWriting'), tone: '' }
    return { label: t('libStatusPlanning'), tone: '' }
  }

  const books = library?.books.filter((b) => matches(b, query)) ?? []

  return (
    <div className="da-app">
      <header className="da-topbar">
        <div className="da-topbar-left">
          <span className="da-brand-mark" aria-hidden="true">A</span>
          <span className="da-book-title">{t('libTitle')}</span>
        </div>
        <div className="da-topbar-right">
          <button type="button" className="da-pill-btn" onClick={() => navigate('/')}>
            {current ? t('libBackToBook') : t('libBack')}
          </button>
          <button type="button" className="da-pill-btn primary" disabled={busy || !library} onClick={newBook} data-testid="library-new">
            ＋ {t('libNewBook')}
          </button>
        </div>
      </header>

      <main className="lib-main">
        {error && <p className="form-error" role="alert">{error}</p>}
        {!library && !error && <div className="da-loading-canvas"><div className="spinner" /></div>}

        {library && library.books.length === 0 && (
          <div className="lib-empty">
            <h2>{t('libEmptyTitle')}</h2>
            <p>{t('libEmptyBody')}</p>
          </div>
        )}

        {library && library.books.length > SEARCH_THRESHOLD && (
          <input
            type="search"
            className="lib-search"
            value={query}
            placeholder={t('libSearch')}
            aria-label={t('libSearch')}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}
        {library && library.books.length > 0 && books.length === 0 && <p className="lib-note">{t('libNoMatch')}</p>}

        <ul className="lib-grid" data-testid="library-grid">
          {books.map((book) => {
            const status = statusOf(book)
            const percent = book.total > 0 ? Math.min(100, Math.round((book.completed / book.total) * 100)) : 0
            return (
              <li key={book.id} className={`lib-card ${book.current ? 'current' : ''}`} data-book={book.id}>
                <div className="lib-card-tags">
                  <span className={`lib-tag ${status.tone}`}>{status.label}</span>
                  {book.current && <span className="lib-tag open">{t('libCurrent')}</span>}
                </div>
                <h2>{titleOf(book)}</h2>
                <p className="lib-synopsis">{book.synopsis || t('libNoSynopsis')}</p>
                <div
                  className="lib-progress"
                  role="progressbar"
                  aria-label={t('libProgress')}
                  aria-valuenow={percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <span style={{ width: `${percent}%` }} />
                </div>
                <div className="lib-meta">
                  <span>{book.completed} / {book.total} {t('chapters')} · {compactNumber(book.words)} {t('words')}</span>
                  <span>{new Date(book.updatedAt).toLocaleDateString(lang === 'vi' ? 'vi-VN' : 'en-GB')}</span>
                </div>
                <div className="lib-actions">
                  <button
                    type="button"
                    className={`da-pill-btn ${book.current ? 'primary' : ''}`}
                    disabled={busy}
                    aria-label={`${book.current ? t('libContinue') : t('libOpen')}: ${titleOf(book)}`}
                    onClick={() => openBook(book)}
                  >
                    {book.current ? t('libContinue') : t('libOpen')}
                  </button>
                  {!book.current && (
                    <button
                      type="button"
                      className="lib-link"
                      disabled={busy}
                      aria-label={`${t('libTrash')}: ${titleOf(book)}`}
                      onClick={() => setConfirm({ kind: 'trash', book })}
                    >
                      {t('libTrash')}
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>

        {library && library.trash.length > 0 && (
          <details className="lib-trash" data-testid="library-trash">
            <summary>{t('libTrashTitle')} ({library.trash.length})</summary>
            <p className="lib-note">{t('libTrashNote')}</p>
            <ul>
              {library.trash.map((book) => (
                <li key={book.id}>
                  <span><b>{titleOf(book)}</b> · {book.completed} {t('chapters')}</span>
                  <button
                    type="button"
                    className="da-pill-btn"
                    disabled={busy}
                    aria-label={`${t('libRestore')}: ${titleOf(book)}`}
                    onClick={() => void changeShelf(() => api.restoreBook(book.id))}
                  >
                    {t('libRestore')}
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </main>

      {confirm && (
        <Modal
          title={confirm.kind === 'trash' ? t('libTrashConfirmTitle') : t('libPauseTitle')}
          onClose={() => setConfirm(null)}
        >
          <p className="lib-confirm-body">
            {confirm.kind === 'trash'
              ? t('libTrashConfirmBody').replace('{title}', () => titleOf(confirm.book))
              : t('libPauseBody').replace('{title}', () => titleOf(current))}
          </p>
          <div className="modal-actions">
            <button type="button" className="button ghost" onClick={() => setConfirm(null)}>{t('btnCancel')}</button>
            <button type="button" className="button primary" onClick={runConfirmed} data-testid="library-confirm">
              {confirm.kind === 'trash' ? t('libTrash') : t('libPauseConfirm')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
