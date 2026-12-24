import { useEffect, useRef, useState } from 'react'
import * as api from '../api/client'
import type { ProviderPreset, SetupProtocolType } from '../api/types'
import { useI18n } from '../i18n/useI18n'
import { formatApiError } from '../utils/apiErrors'
import { Select } from '../components/Select'

// Mirrors bootstrap.RunSetup()'s TUI wizard (internal/bootstrap/setup.go): same four fields
// (provider, API key, base URL, model), same POST /api/setup/complete backing it. On success,
// the parent (App.tsx) swaps to the dashboard with no reload — the runtime is already attached.
export function Onboarding({ onComplete }: { onComplete: () => void }) {
  const { t, lang, setLang } = useI18n()
  const langRef = useRef(lang)
  useEffect(() => { langRef.current = lang }, [lang])
  const [providers, setProviders] = useState<ProviderPreset[] | null>(null)
  const [types, setTypes] = useState<SetupProtocolType[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)

  const [selected, setSelected] = useState('')
  const [customName, setCustomName] = useState('')
  const [protocolType, setProtocolType] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [baseURL, setBaseURL] = useState('')
  const [model, setModel] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)

  useEffect(() => {
    api
      .getSetupProviders()
      .then((res) => {
        setProviders(res.providers)
        setTypes(res.types)
        if (res.providers.length > 0) setSelected(res.providers[0].Name)
      })
      .catch((err) => setLoadError(formatApiError(err, langRef.current)))
  }, [])

  const preset = providers?.find((p) => p.Name === selected)
  const isCustom = preset?.NeedType ?? false

  useEffect(() => {
    if (preset) setBaseURL(preset.BaseURL)
  }, [preset])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setSubmitError(null)
    setSubmitting(true)
    try {
      await api.completeSetup({
        provider: isCustom ? customName.trim() : selected,
        type: isCustom ? protocolType : undefined,
        apiKey: apiKey.trim(),
        baseURL: baseURL.trim(),
        model: model.trim(),
      })
      onComplete()
    } catch (err) {
      setSubmitError(formatApiError(err, lang))
      setSubmitting(false)
    }
  }

  if (loadError) {
    return (
      <div className="placeholder-screen">
        <h1>{t('onboardingTitle')}</h1>
        <p className="form-error">{t('onboardingLoadFailed')}: {loadError}</p>
      </div>
    )
  }
  if (!providers) {
    return (
      <div className="placeholder-screen">
        <h1>{t('onboardingTitle')}</h1>
        <p>{t('onboardingLoading')}</p>
      </div>
    )
  }

  const apiKeyOptional = isCustom || (preset?.APIKeyOptional ?? false)

  return (
    <div className="placeholder-screen">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
        <div>
          <h1>{t('onboardingTitle')}</h1>
          <p>{t('onboardingSubtitle')}</p>
        </div>
        <button
          type="button"
          className="button ghost lang-toggle"
          onClick={() => setLang(lang === 'vi' ? 'en' : 'vi')}
        >
          {lang === 'vi' ? '🇻🇳 VI' : '🇬🇧 EN'}
        </button>
      </div>

      <form onSubmit={submit} className="stack-form" style={{ marginTop: 14 }}>
        <label>
          {t('onboardingProvider')}
          <Select
            value={selected}
            options={providers.map((p) => ({ value: p.Name, label: p.Label }))}
            onChange={(e) => setSelected(e.target.value)}
          />
        </label>

        {isCustom && (
          <>
            <label>
              {t('onboardingCustomName')}
              <input
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="my-proxy"
                required
              />
            </label>
            <label>
              {t('onboardingProtocol')}
              <Select
                value={protocolType}
                placeholder={t('onboardingSelectProtocol')}
                options={types.map((item) => ({ value: item.name, label: item.label }))}
                onChange={(e) => setProtocolType(e.target.value)}
                required
              />
            </label>
          </>
        )}

        <label>
          {t('onboardingApiKey')} {apiKeyOptional && `(${t('onboardingOptional')})`}
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="sk-xxx"
            required={!apiKeyOptional}
          />
        </label>

        <label>
          {t('onboardingBaseUrl')} {!isCustom && `(${t('onboardingOfficialHint')})`}
          <input value={baseURL} onChange={(e) => setBaseURL(e.target.value)} />
        </label>

        <label>
          {t('onboardingModelName')}
          <input
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="e.g. gpt-4o / claude-sonnet-4 / gemini-2.5-pro"
            required
          />
        </label>

        {submitError && <p className="form-error">{submitError}</p>}

        <button type="submit" disabled={submitting}>
          {submitting ? t('onboardingSaving') : t('onboardingSaveContinue')}
        </button>
      </form>
    </div>
  )
}
