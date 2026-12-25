import { useI18n } from '../i18n/useI18n'
import { formatApiError } from '../utils/apiErrors'
import type { useChapterReader } from '../utils/useChapterReader'

type Reader = ReturnType<typeof useChapterReader>

/** Stays at the bottom of the chapter while it is read aloud, or while the voice is being set up. */
export function ReaderBar({ reader }: { reader: Reader }) {
  const { t, lang } = useI18n()
  const { phase, install } = reader
  if (phase === 'off') return null
  const problem = phase === 'error' ? formatApiError(reader.error, lang) : phase === 'missing' ? install?.error : ''
  const listening = phase === 'waiting' || phase === 'playing' || phase === 'paused'

  const message = (() => {
    if (phase === 'installing') return install?.step === 'voices' ? t('readInstallVoices') : t('readInstallPackages')
    if (phase === 'error') return t('readFailed')
    if (phase === 'missing') return install?.noPython ? t('readNoPython') : problem ? t('readInstallFailed') : t('readMissing')
    if (phase === 'waiting') return t('readWaiting')
    return t('readProgress').replace('{n}', String(reader.block + 1)).replace('{total}', String(reader.blockCount))
  })()

  return (
    <div className="reader-bar" role="region" aria-label={t('btnRead')} data-phase={phase}>
      <div className="reader-bar-text">
        <span role={listening ? undefined : 'status'}>{message}</span>
        {listening && <small>{t('readJumpHint')}</small>}
        {problem && !install?.noPython && (
          <details>
            <summary>{t('relmapErrorDetail')}</summary>
            <small>{problem}</small>
          </details>
        )}
      </div>
      {listening && (
        <button type="button" className="da-pill-btn primary" onClick={reader.toggle}>
          {phase === 'paused' ? t('btnReadResume') : t('btnReadPause')}
        </button>
      )}
      {phase === 'missing' && (
        <button type="button" className="da-pill-btn primary" onClick={reader.startInstall}>
          {problem ? t('btnReadRetry') : t('btnReadInstall')}
        </button>
      )}
      {phase === 'error' && (
        <button type="button" className="da-pill-btn primary" onClick={reader.toggle}>{t('btnReadRetry')}</button>
      )}
      <button type="button" className="da-pill-btn" onClick={reader.stop}>
        {listening ? t('btnReadStop') : t('btnReadClose')}
      </button>
    </div>
  )
}
