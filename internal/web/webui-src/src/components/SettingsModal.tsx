import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as api from '../api/client'
import type {
  DiagnosticReport,
  UISnapshot,
  WritingSettings,
} from '../api/types'
import { useI18n } from '../i18n/useI18n'
import { formatApiError } from '../utils/apiErrors'
import { localizeDiagnosticFinding } from '../utils/diagnosticsText'
import {
  SETTINGS_ROLES,
  buildActiveModelTestPayload,
  cloneSettingsDraft,
  collectAllDraftModels,
  createSettingsDraft,
  diffSettingsDraft,
  modelReferencesInDraft,
  removeModelWithReplacement,
  resolveDraftModelName,
  sectionForErrorField,
  switchActiveProvider,
  validateSettingsDraft,
  type SettingsDraft,
  type SettingsSection,
} from '../utils/settingsDraft'
import { Modal } from './Modals'
import { Select, type SelectOption } from './Select'

export type SettingsTab = 'writing' | 'models' | 'budget' | 'tools' | SettingsSection

function mapInitialSection(tab?: SettingsTab): SettingsSection {
  switch (tab) {
    case 'writing':
    case 'story':
      return 'story'
    case 'models':
      return 'models'
    case 'providers':
      return 'providers'
    case 'budget':
      return 'budget'
    case 'tools':
      return 'tools'
    default:
      return 'story'
  }
}

const LANGUAGE_OPTIONS: SelectOption[] = [
  { value: 'auto', label: 'Auto — follow creative brief' },
  { value: 'vi', label: 'Tiếng Việt' },
  { value: 'en', label: 'English' },
  { value: 'zh', label: '中文' },
  { value: 'ja', label: '日本語' },
  { value: 'ko', label: '한국어' },
  { value: 'fr', label: 'Français' },
  { value: 'de', label: 'Deutsch' },
  { value: 'es', label: 'Español' },
]

const REASONING_LEVELS = ['', 'off', 'low', 'medium', 'high', 'xhigh', 'max'] as const

const NOTIFY_EVENT_KINDS = [
  'run_end',
  'budget',
  'advance_gate',
  'stop_guard',
  'plan_start',
  'deadlock',
  'worker_failure',
] as const

function encodeModelChoice(provider: string, model: string): string {
  return `${provider}\0${model}`
}

function decodeModelChoice(encoded: string): { provider: string; model: string } | null {
  if (!encoded) return null
  const idx = encoded.indexOf('\0')
  if (idx <= 0) return null
  return { provider: encoded.slice(0, idx), model: encoded.slice(idx + 1) }
}

export function SettingsModal({
  snapshot,
  initialTab,
  stopAfterRevision,
  unsyncedChaptersCount = 0,
  onStopAfterRevisionChange,
  onClose,
  onNotice,
}: {
  snapshot: UISnapshot | null
  initialTab?: SettingsTab
  stopAfterRevision: boolean
  unsyncedChaptersCount?: number
  onStopAfterRevisionChange: (value: boolean) => void
  onClose: () => void
  onNotice: (value: string) => void
}) {
  const { t, lang } = useI18n()
  const langRef = useRef(lang)
  useEffect(() => { langRef.current = lang }, [lang])

  const [section, setSection] = useState<SettingsSection>(() => mapInitialSection(initialTab))
  const [wsMeta, setWsMeta] = useState<WritingSettings | null>(null)
  const [origin, setOrigin] = useState<SettingsDraft | null>(null)
  const [draft, setDraft] = useState<SettingsDraft | null>(null)
  const [selectedProvider, setSelectedProvider] = useState('')
  const [addingProvider, setAddingProvider] = useState(false)
  const [newProviderName, setNewProviderName] = useState('')
  const [deleteConfirm, setDeleteConfirm] = useState<{
    provider: string
    modelId: string
    modelName: string
    refs: string[]
    replacement: string
  } | null>(null)
  const [newFallbackRole, setNewFallbackRole] = useState<string>('writer')
  const [newFallbackTarget, setNewFallbackTarget] = useState<string>('')
  const [diagnostics, setDiagnostics] = useState<DiagnosticReport | null>(null)

  const [busy, setBusy] = useState(false)
  const [testing, setTesting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errorField, setErrorField] = useState<string | null>(null)
  const [statusMsg, setStatusMsg] = useState('')
  const [showUnsavedPrompt, setShowUnsavedPrompt] = useState(false)
  const unsavedBackBtnRef = useRef<HTMLButtonElement>(null)
  const lastSavedBudgetLimitRef = useRef<number>(10)

  const isRunning = Boolean(snapshot?.IsRunning)
  const readOnly = busy || isRunning

  useEffect(() => {
    Promise.all([api.getWritingSettings(), api.getModelConfiguration()])
      .then(([ws, mc]) => {
        setWsMeta(ws)
        const nextOrigin = createSettingsDraft(ws, mc, snapshot?.AdvanceMode, stopAfterRevision)
        if (nextOrigin.budget.book_usd > 0) {
          lastSavedBudgetLimitRef.current = nextOrigin.budget.book_usd
        }
        setOrigin(nextOrigin)
        setDraft(cloneSettingsDraft(nextOrigin))
        setSelectedProvider(mc.DefaultProvider || mc.Providers[0]?.Name || '')
      })
      .catch((err) => setError(formatApiError(err, langRef.current)))
    // Initialize draft once when the modal opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // R3: Unsaved confirmation dialog focuses "Quay lại" and handles Esc before parent modal.
  useEffect(() => {
    if (!showUnsavedPrompt) return
    unsavedBackBtnRef.current?.focus()
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setShowUnsavedPrompt(false)
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [showUnsavedPrompt])

  const diff = useMemo(() => {
    if (!origin || !draft) return null
    return diffSettingsDraft(origin, draft)
  }, [origin, draft])

  const allModels = useMemo(() => (draft ? collectAllDraftModels(draft) : []), [draft])

  const roleLabel = useCallback((role: string): string => {
    switch (role) {
      case 'architect': return t('ssRoleArchitect')
      case 'writer': return t('ssRoleWriter')
      case 'editor': return t('ssRoleEditor')
      case 'import_segment': return t('ssRoleImportSegment')
      case 'import_analyze': return t('ssRoleImportAnalyze')
      case 'import_synthesize': return t('ssRoleImportSynthesize')
      default: return role.replaceAll('_', ' ')
    }
  }, [t])

  const formatRefLabel = useCallback((ref: string): string => {
    if (ref === 'default') return t('ssRefDefault')
    const fbMatch = ref.match(/^(.+)\s+fallback\[(\d+)\]$/)
    if (fbMatch) {
      const rName = roleLabel(fbMatch[1])
      const num = String(Number(fbMatch[2]) + 1)
      return t('ssRefFallbackFmt').replace('{num}', num).replace('{role}', rName)
    }
    return roleLabel(ref)
  }, [roleLabel, t])

  const reasoningLabel = useCallback((lvl: string, scope: 'active' | 'role'): string => {
    switch (lvl) {
      case '': return scope === 'active' ? t('ssReasoningByModel') : t('ssReasoningByDefault')
      case 'off': return t('ssReasoningOff')
      case 'low': return t('ssReasoningLow')
      case 'medium': return t('ssReasoningMedium')
      case 'high': return t('ssReasoningHigh')
      case 'xhigh': return t('ssReasoningXHigh')
      case 'max': return t('ssReasoningMax')
      default: return lvl
    }
  }, [t])

  const notifyEventLabel = useCallback((kind: string): string => {
    switch (kind) {
      case 'run_end': return t('ssNotifyEvRunEnd')
      case 'budget': return t('ssNotifyEvBudget')
      case 'advance_gate': return t('ssNotifyEvAdvanceGate')
      case 'stop_guard': return t('ssNotifyEvStopGuard')
      case 'plan_start': return t('ssNotifyEvPlanStart')
      case 'deadlock': return t('ssNotifyEvDeadlock')
      case 'worker_failure': return t('ssNotifyEvWorkerFailure')
      default: return kind
    }
  }, [t])

  const styleInfo = useCallback((styleId: string): { label: string; desc: string } => {
    switch (styleId) {
      case 'default':
        return { label: t('ssStyleDefaultName'), desc: t('ssStyleDefaultDesc') }
      case 'fantasy':
        return { label: t('ssStyleFantasyName'), desc: t('ssStyleFantasyDesc') }
      case 'romance':
        return { label: t('ssStyleRomanceName'), desc: t('ssStyleRomanceDesc') }
      case 'suspense':
        return { label: t('ssStyleSuspenseName'), desc: t('ssStyleSuspenseDesc') }
      default:
        return { label: styleId, desc: '' }
    }
  }, [t])

  const styleOptions = useMemo<SelectOption[]>(() => {
    const ids = wsMeta?.styles?.length ? wsMeta.styles : ['default']
    return ids.map((id) => ({ value: id, label: styleInfo(id).label }))
  }, [wsMeta?.styles, styleInfo])

  const activeReasoningOptions = useMemo<SelectOption[]>(
    () => REASONING_LEVELS.map((lvl) => ({ value: lvl, label: reasoningLabel(lvl, 'active') })),
    [reasoningLabel],
  )

  const roleReasoningOptions = useMemo<SelectOption[]>(
    () => REASONING_LEVELS.map((lvl) => ({ value: lvl, label: reasoningLabel(lvl, 'role') })),
    [reasoningLabel],
  )

  const languageOptions = useMemo<SelectOption[]>(
    () => LANGUAGE_OPTIONS.map((opt) => (
      opt.value === 'auto'
        ? { value: 'auto', label: lang === 'vi' ? 'Tự động theo yêu cầu sáng tác' : opt.label }
        : opt
    )),
    [lang],
  )

  const providerOptions = useMemo<SelectOption[]>(() => {
    if (!draft) return []
    return Object.keys(draft.providers).sort().map((name) => ({ value: name, label: name }))
  }, [draft])

  // R1: dropdown always shows the model's current/new name, without "(← old name)".
  const activeModelOptions = useMemo<SelectOption[]>(() => {
    if (!draft) return []
    const prov = draft.providers[draft.activeProvider]
    if (!prov) return []
    const opts: SelectOption[] = []
    const seen = new Set<string>()
    for (const m of prov.models) {
      const refValue = m.originName || m.name.trim()
      const display = m.name.trim()
      if (!refValue || !display || seen.has(refValue)) continue
      seen.add(refValue)
      opts.push({ value: refValue, label: display })
    }
    return opts
  }, [draft])

  const allModelChoiceOptions = useMemo<SelectOption[]>(() => {
    if (!draft) return []
    const opts: SelectOption[] = []
    for (const provName of Object.keys(draft.providers).sort()) {
      const prov = draft.providers[provName]
      for (const m of prov.models) {
        const refValue = m.originName || m.name.trim()
        const display = m.name.trim()
        if (!refValue || !display) continue
        opts.push({
          value: encodeModelChoice(provName, refValue),
          label: `${provName} / ${display}`,
        })
      }
    }
    return opts
  }, [draft])

  function updateDraft(updater: (prev: SettingsDraft) => SettingsDraft) {
    setDraft((prev) => (prev ? updater(prev) : prev))
    setStatusMsg('')
  }

  function updateProvider(name: string, patch: Partial<SettingsDraft['providers'][string]>) {
    updateDraft((prev) => {
      const curr = prev.providers[name]
      if (!curr) return prev
      return {
        ...prev,
        providers: {
          ...prev.providers,
          [name]: { ...curr, ...patch },
        },
      }
    })
  }

  function requestClose() {
    if (busy) return
    if (showUnsavedPrompt) {
      setShowUnsavedPrompt(false)
      return
    }
    if (diff?.isDirty) {
      setShowUnsavedPrompt(true)
      return
    }
    onClose()
  }

  async function saveAll(closeAfter = false): Promise<boolean> {
    if (!origin || !draft || !diff) return false
    if (!diff.isDirty) {
      if (closeAfter) onClose()
      return true
    }

    const issues = validateSettingsDraft(origin, draft, { isRunning })
    if (issues.length > 0) {
      const first = issues[0]
      setSection(first.section)
      setErrorField(first.field)
      setError(formatApiError({ code: first.code, message: first.message }, lang))
      return false
    }

    setBusy(true)
    setError(null)
    setErrorField(null)
    setStatusMsg('')
    try {
      const hasBackendPayload = Object.keys(diff.payload).length > 0
      if (hasBackendPayload) {
        const res = await api.applySettings(diff.payload as Record<string, unknown>)
        setWsMeta(res.settings)
        const nextStop = diff.stopAfterRevisionChanged ? draft.stopAfterRevision : origin.stopAfterRevision
        if (diff.stopAfterRevisionChanged) {
          onStopAfterRevisionChange(draft.stopAfterRevision)
        }
        const refreshed = createSettingsDraft(res.settings, res.config, res.advanceMode, nextStop)
        if (refreshed.budget.book_usd > 0) {
          lastSavedBudgetLimitRef.current = refreshed.budget.book_usd
        }
        setOrigin(refreshed)
        setDraft(cloneSettingsDraft(refreshed))
      } else if (diff.stopAfterRevisionChanged) {
        onStopAfterRevisionChange(draft.stopAfterRevision)
        const refreshed = cloneSettingsDraft(draft)
        setOrigin(refreshed)
      }

      const okMsg = t('ssSavedToast')
      setStatusMsg(okMsg)
      onNotice(okMsg)
      setShowUnsavedPrompt(false)
      if (closeAfter) onClose()
      return true
    } catch (err) {
      const apiErr = err as api.ApiError
      const targetSection = sectionForErrorField(apiErr.field, apiErr.code)
      if (targetSection) setSection(targetSection)
      setErrorField(apiErr.field || null)
      setError(formatApiError(err, lang))
      return false
    } finally {
      setBusy(false)
    }
  }

  async function pauseEngine() {
    setBusy(true)
    setError(null)
    try {
      await api.abort()
      onNotice(t('btnPause'))
    } catch (err) {
      setError(formatApiError(err, lang))
    } finally {
      setBusy(false)
    }
  }

  async function testActiveConnection() {
    if (!draft) return
    const payload = buildActiveModelTestPayload(draft)
    if (!payload) {
      setErrorField('activeModel')
      setError(formatApiError({ code: 'model_required', message: 'Select a model first.' }, lang))
      return
    }
    setTesting(true)
    setError(null)
    setErrorField(null)
    setStatusMsg('')
    try {
      await api.testProvider(payload)
      const msg = t('ssTestConnectionPassed')
        .replace('{provider}', payload.provider)
        .replace('{model}', payload.testModel)
      setStatusMsg(msg)
      onNotice(msg)
    } catch (err) {
      setError(formatApiError(err, lang))
    } finally {
      setTesting(false)
    }
  }

  async function runTool(task: () => Promise<unknown>, success: string) {
    setBusy(true)
    setError(null)
    setStatusMsg('')
    try {
      await task()
      setStatusMsg(success)
      onNotice(success)
    } catch (err) {
      setError(formatApiError(err, lang))
    } finally {
      setBusy(false)
    }
  }

  function createInlineProvider(e: React.FormEvent) {
    e.preventDefault()
    if (!draft) return
    const nextName = newProviderName.trim()
    if (!nextName) return
    if (draft.providers[nextName]) {
      setSelectedProvider(nextName)
      setNewProviderName('')
      setAddingProvider(false)
      return
    }
    updateDraft((prev) => ({
      ...prev,
      providers: {
        ...prev.providers,
        [nextName]: {
          name: nextName,
          isNew: true,
          type: 'openai',
          api: '',
          baseURL: '',
          models: [{ id: `${nextName}::new::${Date.now()}`, originName: '', name: '', context_window: 0 }],
          hasAPIKey: false,
          apiKeyHint: '',
          requiresAPIKey: false,
          apiKeyAction: 'keep',
          apiKey: '',
        },
      },
    }))
    setSelectedProvider(nextName)
    setNewProviderName('')
    setAddingProvider(false)
  }

  function handleRequestDeleteModel(providerName: string, modelId: string, modelName: string, originName: string) {
    if (!draft) return
    const refName = originName || modelName.trim()
    const refs = refName ? modelReferencesInDraft(draft, providerName, refName) : []
    if (refs.length === 0) {
      updateDraft((prev) => removeModelWithReplacement(prev, providerName, modelId))
      return
    }
    const candidates = allModels.filter(
      (opt) => !(opt.provider === providerName && opt.model === modelName.trim()),
    )
    setDeleteConfirm({
      provider: providerName,
      modelId,
      modelName: modelName.trim() || originName,
      refs,
      replacement: candidates[0] ? encodeModelChoice(candidates[0].provider, candidates[0].model) : '',
    })
  }

  function confirmReplaceAndDelete() {
    if (!deleteConfirm || !draft) return
    const decoded = decodeModelChoice(deleteConfirm.replacement)
    if (!decoded) return
    updateDraft((prev) =>
      removeModelWithReplacement(prev, deleteConfirm.provider, deleteConfirm.modelId, decoded),
    )
    setDeleteConfirm(null)
  }

  function addFallbackRow() {
    if (!draft) return
    const decoded = decodeModelChoice(newFallbackTarget)
    if (!decoded) return
    updateDraft((prev) => {
      const existing = prev.roles[newFallbackRole] || {
        provider: prev.activeProvider,
        model: prev.activeModel,
        reasoning_effort: '',
        fallbacks: [],
      }
      return {
        ...prev,
        roles: {
          ...prev.roles,
          [newFallbackRole]: {
            ...existing,
            fallbacks: [...existing.fallbacks, decoded],
          },
        },
      }
    })
    setNewFallbackTarget('')
  }

  function removeFallbackRow(roleName: string, idx: number) {
    updateDraft((prev) => {
      const existing = prev.roles[roleName]
      if (!existing) return prev
      return {
        ...prev,
        roles: {
          ...prev.roles,
          [roleName]: {
            ...existing,
            fallbacks: existing.fallbacks.filter((_, i) => i !== idx),
          },
        },
      }
    })
  }

  function toggleNotifyEvent(kind: string) {
    updateDraft((prev) => {
      const has = prev.notify.events.includes(kind)
      const nextEvents = has
        ? prev.notify.events.filter((ev) => ev !== kind)
        : [...prev.notify.events, kind]
      return {
        ...prev,
        notify: { ...prev.notify, events: nextEvents },
      }
    })
  }

  const navItems: { id: SettingsSection; label: string; scope: string }[] = [
    { id: 'story', label: t('ssNavStory'), scope: t('ssNavStoryScope') },
    { id: 'models', label: t('ssNavModels'), scope: t('ssNavModelsScope') },
    { id: 'providers', label: t('ssNavProviders'), scope: t('ssNavProvidersScope') },
    { id: 'budget', label: t('ssNavBudget'), scope: t('ssNavBudgetScope') },
    { id: 'tools', label: t('ssNavTools'), scope: t('ssNavToolsScope') },
  ]

  const dirtySet = new Set(diff?.dirtySections || [])
  const currentProvider = draft ? (draft.providers[selectedProvider] || Object.values(draft.providers)[0] || null) : null
  const activeStyleMeta = draft ? styleInfo(draft.style) : null
  const budgetEnabled = Boolean(draft && draft.budget.book_usd > 0)
  const warnPct = draft ? Math.round((draft.budget.warn_ratio || 0.8) * 100) : 80
  const dirtyText = !diff || !diff.isDirty
    ? t('ssFooterSaved')
    : diff.dirtyCount === 1
      ? t('ssFooterDirtyOne')
      : t('ssFooterDirtyMany').replace('{count}', String(diff.dirtyCount))

  const allFallbacks = useMemo(() => {
    if (!draft) return []
    const rows: { role: string; index: number; provider: string; model: string }[] = []
    for (const role of SETTINGS_ROLES) {
      const rc = draft.roles[role]
      if (!rc?.fallbacks?.length) continue
      rc.fallbacks.forEach((fb, index) => {
        rows.push({ role, index, provider: fb.provider, model: fb.model })
      })
    }
    return rows
  }, [draft])

  return (
    <Modal
      title={t('settingsModalTitle')}
      subtitle={t('settingsModalSubtitle')}
      onClose={requestClose}
      wide
      className="settings-studio-modal"
    >
      {!draft || !origin ? (
        <p className="ss-loading">{t('ssLoadingSettings')}</p>
      ) : (
        <div className="ss-shell">
          {isRunning && (
            <div className="ss-running-banner" role="status" data-testid="settings-running-banner">
              <span>{t('ssRunningBanner')}</span>
              <button
                type="button"
                className="button ghost ss-banner-btn"
                disabled={busy}
                onClick={() => void pauseEngine()}
              >
                {t('ssBtnPauseNow')}
              </button>
            </div>
          )}

          <div className="ss-layout">
            <nav className="ss-nav" aria-label={t('settingsModalTitle')}>
              {navItems.map((item) => {
                const isDirty = dirtySet.has(item.id)
                const isActive = section === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-section={item.id}
                    className={`ss-nav-item ${isActive ? 'active' : ''}`}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => { setSection(item.id); setError(null); setErrorField(null) }}
                  >
                    <span className="ss-nav-row">
                      <span className="ss-nav-label">{item.label}</span>
                      {isDirty && <span className="ss-dirty-dot" aria-label={t('ssDirtyDotAria')} />}
                    </span>
                    <small className="ss-nav-scope">{item.scope}</small>
                  </button>
                )
              })}
            </nav>

            <div className="ss-content">
              <div className="ss-section-header">
                <h3>{navItems.find((i) => i.id === section)?.label}</h3>
                <span className="ss-scope-chip">{navItems.find((i) => i.id === section)?.scope}</span>
              </div>

              {section === 'story' && (
                <div className="ss-stack">
                  <div className="ss-field-group">
                    <span className="ss-label">{t('ssChapterModeTitle')}</span>
                    <div className="ss-choice-grid">
                      <button
                        type="button"
                        className={`ss-choice-card ${draft.advanceMode === 'review' ? 'selected' : ''}`}
                        aria-pressed={draft.advanceMode === 'review'}
                        disabled={busy}
                        data-testid="mode-card-review"
                        onClick={() => updateDraft((p) => ({ ...p, advanceMode: 'review' }))}
                      >
                        <strong>{t('ssModeReviewTitle')}</strong>
                        <span>{t('ssModeReviewDesc')}</span>
                      </button>
                      <button
                        type="button"
                        className={`ss-choice-card ${draft.advanceMode === 'auto' ? 'selected' : ''}`}
                        aria-pressed={draft.advanceMode === 'auto'}
                        disabled={busy}
                        data-testid="mode-card-auto"
                        onClick={() => updateDraft((p) => ({ ...p, advanceMode: 'auto' }))}
                      >
                        <strong>{t('ssModeAutoTitle')}</strong>
                        <span>{t('ssModeAutoDesc')}</span>
                      </button>
                    </div>
                  </div>

                  <div className="ss-field-group">
                    <span className="ss-label">{t('ssAfterRevTitle')}</span>
                    {draft.advanceMode === 'review' ? (
                      <p className="ss-locked-note" data-testid="after-revision-locked-note">
                        {t('ssAfterRevLocked')}
                      </p>
                    ) : (
                      <div className="ss-choice-grid">
                        <button
                          type="button"
                          className={`ss-choice-card ${draft.stopAfterRevision ? 'selected' : ''}`}
                          aria-pressed={draft.stopAfterRevision}
                          disabled={busy}
                          onClick={() => updateDraft((p) => ({ ...p, stopAfterRevision: true }))}
                        >
                          <strong>{t('ssAfterRevStopTitle')}</strong>
                          <span>{t('ssAfterRevStopDesc')}</span>
                        </button>
                        <button
                          type="button"
                          className={`ss-choice-card ${!draft.stopAfterRevision ? 'selected' : ''}`}
                          aria-pressed={!draft.stopAfterRevision}
                          disabled={busy}
                          onClick={() => updateDraft((p) => ({ ...p, stopAfterRevision: false }))}
                        >
                          <strong>{t('ssAfterRevContinueTitle')}</strong>
                          <span>{t('ssAfterRevContinueDesc')}</span>
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="ss-form-grid-2">
                    <label className="ss-field">
                      <span className="ss-label">{t('ssBookLangTitle')}</span>
                      <Select
                        disabled={readOnly}
                        value={draft.bookLanguage}
                        invalid={errorField === 'bookLanguage'}
                        options={languageOptions}
                        data-testid="book-language-select"
                        onChange={(e) => updateDraft((p) => ({ ...p, bookLanguage: e.target.value }))}
                      />
                      <small className="ss-hint">{t('ssBookLangHint')}</small>
                    </label>

                    <label className="ss-field">
                      <span className="ss-label-row">
                        <span className="ss-label">{t('ssStyleTitle')}</span>
                        <span className="ss-inline-badge">{t('ssStyleGlobalBadge')}</span>
                      </span>
                      <Select
                        disabled={readOnly}
                        value={draft.style}
                        invalid={errorField === 'style'}
                        options={styleOptions}
                        data-testid="writing-style-select"
                        onChange={(e) => updateDraft((p) => ({ ...p, style: e.target.value }))}
                      />
                      {activeStyleMeta?.desc && <small className="ss-hint">{activeStyleMeta.desc}</small>}
                    </label>
                  </div>
                </div>
              )}

              {section === 'models' && (
                <div className="ss-stack">
                  <div className="ss-active-card">
                    <div className="ss-card-head">
                      <h4>{t('ssActiveCardTitle')}</h4>
                      <button
                        type="button"
                        className="button ghost ss-btn-compact"
                        disabled={busy || testing || !draft.activeModel}
                        data-testid="btn-test-active-connection"
                        onClick={() => void testActiveConnection()}
                      >
                        {testing ? t('ssTestingConnection') : t('ssBtnTestConnection')}
                      </button>
                    </div>
                    <div className="ss-form-grid-3">
                      <label className="ss-field">
                        <span className="ss-label">{t('ssActiveProvider')}</span>
                        <Select
                          disabled={readOnly}
                          value={draft.activeProvider}
                          invalid={errorField === 'activeProvider'}
                          options={providerOptions}
                          data-testid="active-provider-select"
                          onChange={(e) => updateDraft((p) => switchActiveProvider(p, e.target.value))}
                        />
                      </label>
                      <label className="ss-field">
                        <span className="ss-label">{t('ssActiveModel')}</span>
                        <Select
                          disabled={readOnly}
                          value={draft.activeModel}
                          invalid={errorField === 'activeModel'}
                          placeholder={t('ssSelectModelPlaceholder')}
                          options={activeModelOptions}
                          data-testid="active-model-select"
                          onChange={(e) => updateDraft((p) => ({ ...p, activeModel: e.target.value }))}
                        />
                      </label>
                      <label className="ss-field">
                        <span className="ss-label">{t('ssActiveReasoning')}</span>
                        <Select
                          disabled={readOnly}
                          value={draft.reasoningEffort}
                          invalid={errorField === 'reasoningEffort'}
                          options={activeReasoningOptions}
                          onChange={(e) => updateDraft((p) => ({ ...p, reasoningEffort: e.target.value }))}
                        />
                      </label>
                    </div>
                  </div>

                  <div className="ss-card">
                    <div className="ss-card-head">
                      <h4>{t('ssRoleTableTitle')}</h4>
                      <small className="ss-hint">{t('ssRoleTableHint')}</small>
                    </div>
                    <div className="ss-role-table">
                      <div className="ss-role-row ss-role-head">
                        <span>{t('ssRoleTaskHeader')}</span>
                        <span>{t('ssRoleModelHeader')}</span>
                        <span>{t('ssRoleReasoningHeader')}</span>
                      </div>
                      {SETTINGS_ROLES.map((roleName) => {
                        const rc = draft.roles[roleName]
                        const selectedVal = rc ? encodeModelChoice(rc.provider, rc.model) : ''
                        const roleOpts: SelectOption[] = allModelChoiceOptions.map((opt) => ({ ...opt }))
                        if (selectedVal && !roleOpts.some((o) => o.value === selectedVal)) {
                          roleOpts.unshift({ value: selectedVal, label: `${rc.provider} / ${rc.model}` })
                        }
                        return (
                          <div className="ss-role-row" key={roleName}>
                            <span className="ss-role-name">{roleLabel(roleName)}</span>
                            <Select
                              disabled={readOnly}
                              value={selectedVal}
                              invalid={errorField === `role:${roleName}`}
                              placeholder={t('ssRoleFollowDefault')}
                              options={roleOpts}
                              onChange={(e) => {
                                const decoded = decodeModelChoice(e.target.value)
                                updateDraft((prev) => {
                                  const nextRoles = { ...prev.roles }
                                  if (!decoded) {
                                    delete nextRoles[roleName]
                                  } else {
                                    nextRoles[roleName] = {
                                      provider: decoded.provider,
                                      model: decoded.model,
                                      reasoning_effort: prev.roles[roleName]?.reasoning_effort || '',
                                      fallbacks: prev.roles[roleName]?.fallbacks || [],
                                    }
                                  }
                                  return { ...prev, roles: nextRoles }
                                })
                              }}
                            />
                            <Select
                              disabled={readOnly || !rc}
                              value={rc?.reasoning_effort || ''}
                              options={roleReasoningOptions}
                              onChange={(e) => {
                                const nextEffort = e.target.value
                                updateDraft((prev) => {
                                  const curr = prev.roles[roleName]
                                  if (!curr) return prev
                                  return {
                                    ...prev,
                                    roles: {
                                      ...prev.roles,
                                      [roleName]: { ...curr, reasoning_effort: nextEffort },
                                    },
                                  }
                                })
                              }}
                            />
                          </div>
                        )
                      })}
                    </div>
                  </div>

                  <div className="ss-card">
                    <div className="ss-card-head">
                      <h4>{t('ssFallbacksTitle')}</h4>
                      <small className="ss-hint">{t('ssFallbacksHint')}</small>
                    </div>
                    {allFallbacks.length === 0 ? (
                      <p className="ss-empty-note">{t('ssFallbackEmpty')}</p>
                    ) : (
                      <div className="ss-fallback-list">
                        {allFallbacks.map((fb) => (
                          <div className="ss-fallback-row" key={`${fb.role}-${fb.index}`}>
                            <span className="ss-fallback-role">{roleLabel(fb.role)}</span>
                            <span className="ss-fallback-target">
                              {fb.provider} / {resolveDraftModelName(draft, fb.provider, fb.model)}
                            </span>
                            <button
                              type="button"
                              className="button ghost ss-btn-compact"
                              disabled={readOnly}
                              onClick={() => removeFallbackRow(fb.role, fb.index)}
                            >
                              {t('ssBtnRemove')}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="ss-fallback-add">
                      <Select
                        disabled={readOnly}
                        value={newFallbackRole}
                        aria-label={t('ssFallbackRoleLabel')}
                        options={SETTINGS_ROLES.map((r) => ({ value: r, label: roleLabel(r) }))}
                        onChange={(e) => setNewFallbackRole(e.target.value)}
                      />
                      <Select
                        disabled={readOnly}
                        value={newFallbackTarget}
                        aria-label={t('ssFallbackTargetLabel')}
                        placeholder={t('ssSelectModelPlaceholder')}
                        options={allModelChoiceOptions}
                        onChange={(e) => setNewFallbackTarget(e.target.value)}
                      />
                      <button
                        type="button"
                        className="button ghost"
                        disabled={readOnly || !newFallbackTarget}
                        onClick={addFallbackRow}
                      >
                        ＋ {t('ssBtnAddFallback')}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {section === 'providers' && (
                <div className="ss-provider-layout">
                  <aside className="ss-provider-list">
                    {Object.values(draft.providers)
                      .sort((a, b) => a.name.localeCompare(b.name))
                      .map((p) => (
                        <button
                          key={p.name}
                          type="button"
                          className={`ss-provider-item ${currentProvider?.name === p.name ? 'active' : ''}`}
                          onClick={() => { setSelectedProvider(p.name); setDeleteConfirm(null) }}
                        >
                          <b>{p.name}</b>
                          <small>
                            {t('ssProviderModelsCount').replace('{count}', String(p.models.length))} ·{' '}
                            {p.apiKeyAction === 'replace' && p.apiKey.trim()
                              ? '•••'
                              : p.hasAPIKey && p.apiKeyAction !== 'clear'
                                ? p.apiKeyHint
                                : t('ssProviderNoKey')}
                          </small>
                        </button>
                      ))}

                    {!addingProvider ? (
                      <button
                        type="button"
                        className="ss-provider-add"
                        disabled={readOnly}
                        onClick={() => setAddingProvider(true)}
                      >
                        ＋ {t('ssBtnAddProvider')}
                      </button>
                    ) : (
                      <form className="ss-inline-add" onSubmit={createInlineProvider}>
                        <input
                          autoFocus
                          className="ss-input"
                          value={newProviderName}
                          onChange={(e) => setNewProviderName(e.target.value)}
                          placeholder={t('providerNamePlaceholder')}
                        />
                        <div className="ss-inline-add-btns">
                          <button type="submit" className="button primary ss-btn-compact">{t('btnCreateProvider')}</button>
                          <button type="button" className="button ghost ss-btn-compact" onClick={() => setAddingProvider(false)}>×</button>
                        </div>
                      </form>
                    )}
                  </aside>

                  {currentProvider && (
                    <div className="ss-stack">
                      <label className="ss-field">
                        <span className="ss-label">{t('ssProviderApiKeyLabel')}</span>
                        <div className="ss-key-row">
                          <input
                            type="password"
                            autoComplete="new-password"
                            className={`ss-input ${errorField === `provider:${currentProvider.name}:apiKey` ? 'is-invalid' : ''}`}
                            disabled={readOnly || currentProvider.apiKeyAction === 'clear'}
                            value={currentProvider.apiKey}
                            placeholder={
                              currentProvider.hasAPIKey && currentProvider.apiKeyAction !== 'clear'
                                ? t('ssProviderApiKeyKeepPlaceholder').replace('{hint}', currentProvider.apiKeyHint)
                                : t('ssProviderApiKeyEmptyPlaceholder')
                            }
                            onChange={(e) => {
                              const val = e.target.value
                              updateProvider(currentProvider.name, {
                                apiKey: val,
                                apiKeyAction: val ? 'replace' : 'keep',
                              })
                            }}
                          />
                          {currentProvider.hasAPIKey && !currentProvider.requiresAPIKey && (
                            <button
                              type="button"
                              className="button ghost"
                              disabled={readOnly}
                              onClick={() =>
                                updateProvider(currentProvider.name, {
                                  apiKey: '',
                                  apiKeyAction: currentProvider.apiKeyAction === 'clear' ? 'keep' : 'clear',
                                })
                              }
                            >
                              {currentProvider.apiKeyAction === 'clear'
                                ? t('ssProviderApiKeyUndoClear')
                                : t('ssProviderApiKeyClear')}
                            </button>
                          )}
                        </div>
                      </label>

                      <div className="ss-card">
                        <div className="ss-card-head">
                          <h4>{t('ssProviderModelsLabel')}</h4>
                          <button
                            type="button"
                            className="button ghost ss-btn-compact"
                            disabled={readOnly}
                            onClick={() =>
                              updateProvider(currentProvider.name, {
                                models: [
                                  ...currentProvider.models,
                                  {
                                    id: `${currentProvider.name}::new::${Date.now()}::${currentProvider.models.length}`,
                                    originName: '',
                                    name: '',
                                    context_window: 0,
                                  },
                                ],
                              })
                            }
                          >
                            ＋ {t('ssProviderBtnAddModel')}
                          </button>
                        </div>

                        <div className="ss-model-list">
                          {currentProvider.models.map((model, idx) => {
                            const renamedFrom = model.originName && model.name.trim() && model.name.trim() !== model.originName
                              ? model.originName
                              : ''
                            const rowInvalid =
                              errorField === `provider:${currentProvider.name}:modelIndex:${idx}` ||
                              errorField === `provider:${currentProvider.name}:model:${model.name.trim()}`
                            return (
                              <div key={model.id} className="ss-model-item">
                                <div className="ss-model-item-row">
                                  <input
                                    className={`ss-input ${rowInvalid ? 'is-invalid' : ''}`}
                                    aria-invalid={rowInvalid || undefined}
                                    disabled={readOnly}
                                    value={model.name}
                                    data-testid={`provider-model-input-${idx}`}
                                    placeholder={t('ssProviderModelPlaceholder')}
                                    onChange={(e) => {
                                      const nextName = e.target.value
                                      updateProvider(currentProvider.name, {
                                        models: currentProvider.models.map((m) =>
                                          m.id === model.id ? { ...m, name: nextName } : m,
                                        ),
                                      })
                                    }}
                                  />
                                  <button
                                    type="button"
                                    className="ss-icon-btn"
                                    disabled={readOnly}
                                    aria-label={t('ssBtnRemove')}
                                    onClick={() =>
                                      handleRequestDeleteModel(
                                        currentProvider.name,
                                        model.id,
                                        model.name,
                                        model.originName,
                                      )
                                    }
                                  >
                                    ×
                                  </button>
                                </div>
                                {renamedFrom && (
                                  <small className="ss-rename-hint">
                                    {t('ssProviderRenameHint').replace('{from}', renamedFrom)}
                                  </small>
                                )}
                              </div>
                            )
                          })}
                        </div>

                        {deleteConfirm && deleteConfirm.provider === currentProvider.name && (
                          <div className="ss-delete-blocker" role="alert">
                            <strong>
                              {t('ssProviderDeleteBlockedTitle').replace('{model}', deleteConfirm.modelName)}
                            </strong>
                            <small>
                              {t('ssProviderDeleteBlockedRefs').replace(
                                '{refs}',
                                deleteConfirm.refs.map(formatRefLabel).join(', '),
                              )}
                            </small>
                            <div className="ss-delete-blocker-actions">
                              <Select
                                value={deleteConfirm.replacement}
                                placeholder={t('ssProviderReplaceLabel')}
                                options={allModelChoiceOptions.filter((opt) => {
                                  const d = decodeModelChoice(opt.value)
                                  return !(d && d.provider === deleteConfirm.provider && d.model === deleteConfirm.modelName)
                                })}
                                onChange={(e) => setDeleteConfirm({ ...deleteConfirm, replacement: e.target.value })}
                              />
                              <button
                                type="button"
                                className="button primary ss-btn-compact"
                                disabled={!deleteConfirm.replacement}
                                onClick={confirmReplaceAndDelete}
                              >
                                {t('ssProviderBtnReplaceDelete')}
                              </button>
                              <button
                                type="button"
                                className="button ghost ss-btn-compact"
                                onClick={() => setDeleteConfirm(null)}
                              >
                                {t('ssProviderBtnKeep')}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      <details className="ss-advanced">
                        <summary>{t('ssProviderAdvanced')}</summary>
                        <div className="ss-advanced-body">
                          <div className="ss-form-grid-2">
                            <label className="ss-field">
                              <span className="ss-label">{t('ssProviderProtocol')}</span>
                              <Select
                                disabled={readOnly}
                                value={currentProvider.type}
                                options={[
                                  { value: '', label: t('ssProviderProtocolDefault') },
                                  { value: 'openai', label: 'OpenAI compatible' },
                                  { value: 'anthropic', label: 'Anthropic' },
                                  { value: 'gemini', label: 'Gemini' },
                                ]}
                                onChange={(e) => updateProvider(currentProvider.name, { type: e.target.value })}
                              />
                            </label>
                            <label className="ss-field">
                              <span className="ss-label">{t('ssProviderEndpoint')}</span>
                              <Select
                                disabled={readOnly}
                                value={currentProvider.api || 'chat'}
                                options={[
                                  { value: 'chat', label: t('ssProviderChatCompletions') },
                                  { value: 'responses', label: t('ssProviderResponsesAPI') },
                                ]}
                                onChange={(e) => updateProvider(currentProvider.name, { api: e.target.value })}
                              />
                            </label>
                          </div>

                          <label className="ss-field">
                            <span className="ss-label">{t('ssProviderBaseURL')}</span>
                            <input
                              className="ss-input"
                              disabled={readOnly}
                              value={currentProvider.baseURL}
                              placeholder={t('ssProviderBaseURLPlaceholder')}
                              onChange={(e) => updateProvider(currentProvider.name, { baseURL: e.target.value })}
                            />
                          </label>

                          <div className="ss-field-group">
                            <span className="ss-label">{t('ssProviderCtxPerModel')}</span>
                            <small className="ss-hint">{t('ssProviderCtxPriorityHint')}</small>
                            {currentProvider.models.map((m) => (
                              <div className="ss-ctx-row" key={m.id}>
                                <span>{m.name.trim() || t('ssProviderModelPlaceholder')}</span>
                                <input
                                  type="number"
                                  min="0"
                                  className="ss-input"
                                  disabled={readOnly}
                                  value={m.context_window || ''}
                                  placeholder={t('ssProviderCtxAutoPlaceholder')}
                                  onChange={(e) => {
                                    const nextCtx = Math.max(0, Number(e.target.value) || 0)
                                    updateProvider(currentProvider.name, {
                                      models: currentProvider.models.map((item) =>
                                        item.id === m.id ? { ...item, context_window: nextCtx } : item,
                                      ),
                                    })
                                  }}
                                />
                              </div>
                            ))}
                          </div>

                          {(draft.contextWindow > 0 || origin.contextWindow > 0) && (
                            <label className="ss-field">
                              <span className="ss-label">{t('ssProviderLegacyCtx')}</span>
                              <input
                                type="number"
                                min="0"
                                className="ss-input"
                                disabled={readOnly}
                                value={draft.contextWindow || ''}
                                placeholder={t('ssProviderCtxAutoPlaceholder')}
                                onChange={(e) =>
                                  updateDraft((p) => ({
                                    ...p,
                                    contextWindow: Math.max(0, Number(e.target.value) || 0),
                                  }))
                                }
                              />
                              <small className="ss-hint">{t('ssProviderCtxPriorityHint')}</small>
                            </label>
                          )}
                        </div>
                      </details>
                    </div>
                  )}
                </div>
              )}

              {section === 'budget' && (
                <div className="ss-stack">
                  <div className="ss-card">
                    <div className="ss-card-head">
                      <h4>{t('ssBudgetToggleTitle')}</h4>
                      <small className="ss-hint">{t('ssBudgetToggleDesc')}</small>
                    </div>
                    <div className="ss-choice-grid">
                      <button
                        type="button"
                        className={`ss-choice-card ${!budgetEnabled ? 'selected' : ''}`}
                        aria-pressed={!budgetEnabled}
                        disabled={readOnly}
                        data-testid="budget-toggle-off"
                        onClick={() =>
                          updateDraft((p) => {
                            if (p.budget.book_usd > 0) lastSavedBudgetLimitRef.current = p.budget.book_usd
                            return { ...p, budget: { ...p.budget, book_usd: 0 } }
                          })
                        }
                      >
                        <strong>{t('ssBudgetToggleOff')}</strong>
                        <span>{t('ssBudgetToggleOffDesc')}</span>
                      </button>
                      <button
                        type="button"
                        className={`ss-choice-card ${budgetEnabled ? 'selected' : ''}`}
                        aria-pressed={budgetEnabled}
                        disabled={readOnly}
                        data-testid="budget-toggle-on"
                        onClick={() =>
                          updateDraft((p) => ({
                            ...p,
                            budget: {
                              ...p.budget,
                              book_usd: p.budget.book_usd > 0 ? p.budget.book_usd : lastSavedBudgetLimitRef.current,
                            },
                          }))
                        }
                      >
                        <strong>{t('ssBudgetToggleOn')}</strong>
                        <span>{t('ssBudgetToggleOnDesc')}</span>
                      </button>
                    </div>

                    {budgetEnabled && (
                      <div className="ss-budget-fields">
                        <div className="ss-form-grid-2">
                          <label className="ss-field">
                            <span className="ss-label">{t('ssBudgetLimitLabel')}</span>
                            <input
                              type="number"
                              min="0.01"
                              step="0.5"
                              className={`ss-input ${errorField === 'budget.book_usd' ? 'is-invalid' : ''}`}
                              disabled={readOnly}
                              value={draft.budget.book_usd}
                              data-testid="budget-limit-input"
                              onChange={(e) => {
                                const val = Math.max(0, Number(e.target.value) || 0)
                                if (val > 0) lastSavedBudgetLimitRef.current = val
                                updateDraft((p) => ({
                                  ...p,
                                  budget: { ...p.budget, book_usd: val },
                                }))
                              }}
                            />
                          </label>
                          <label className="ss-field">
                            <span className="ss-label">{t('ssBudgetWarnPctLabel')}</span>
                            <input
                              type="number"
                              min="1"
                              max="99"
                              step="1"
                              className={`ss-input ${errorField === 'budget.warn_ratio' ? 'is-invalid' : ''}`}
                              disabled={readOnly}
                              value={warnPct}
                              data-testid="budget-warn-pct-input"
                              onChange={(e) => {
                                const pct = Math.max(0, Math.min(100, Number(e.target.value) || 0))
                                updateDraft((p) => ({
                                  ...p,
                                  budget: { ...p.budget, warn_ratio: pct / 100 },
                                }))
                              }}
                            />
                            <small className="ss-hint">{t('ssBudgetWarnPctHint')}</small>
                          </label>
                        </div>

                        <div className="ss-field-group">
                          <span className="ss-label">{t('ssBudgetOnLimitTitle')}</span>
                          <div className="ss-choice-grid">
                            <button
                              type="button"
                              className={`ss-choice-card ${!draft.budget.hard_stop ? 'selected' : ''}`}
                              aria-pressed={!draft.budget.hard_stop}
                              disabled={readOnly}
                              onClick={() =>
                                updateDraft((p) => ({
                                  ...p,
                                  budget: { ...p.budget, hard_stop: false },
                                }))
                              }
                            >
                              <strong>{t('ssBudgetStopGraceTitle')}</strong>
                              <span>{t('ssBudgetStopGraceDesc')}</span>
                            </button>
                            <button
                              type="button"
                              className={`ss-choice-card ${draft.budget.hard_stop ? 'selected' : ''}`}
                              aria-pressed={draft.budget.hard_stop}
                              disabled={readOnly}
                              onClick={() =>
                                updateDraft((p) => ({
                                  ...p,
                                  budget: { ...p.budget, hard_stop: true },
                                }))
                              }
                            >
                              <strong>{t('ssBudgetStopNowTitle')}</strong>
                              <span>{t('ssBudgetStopNowDesc')}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="ss-card">
                    <label className="ss-switch-row">
                      <span>
                        <strong>{t('ssNotifyToggleTitle')}</strong>
                        <small>{t('ssNotifyToggleDesc')}</small>
                      </span>
                      <input
                        type="checkbox"
                        disabled={readOnly}
                        checked={draft.notify.enabled}
                        onChange={(e) =>
                          updateDraft((p) => ({
                            ...p,
                            notify: { ...p.notify, enabled: e.target.checked },
                          }))
                        }
                      />
                    </label>

                    <details className="ss-advanced">
                      <summary>{t('ssNotifyAdvanced')}</summary>
                      <div className="ss-advanced-body">
                        <label className="ss-field">
                          <span className="ss-label">{t('ssNotifyCommandLabel')}</span>
                          <input
                            className="ss-input"
                            disabled={readOnly}
                            value={draft.notify.command}
                            placeholder={t('ssNotifyCommandPlaceholder')}
                            onChange={(e) =>
                              updateDraft((p) => ({
                                ...p,
                                notify: { ...p.notify, command: e.target.value },
                              }))
                            }
                          />
                        </label>
                        <div className="ss-field-group">
                          <span className="ss-label">{t('ssNotifyEventsLabel')}</span>
                          <small className="ss-hint">{t('ssNotifyEventsHint')}</small>
                          <div className="ss-checkbox-grid">
                            {NOTIFY_EVENT_KINDS.map((kind) => (
                              <label className="ss-check-item" key={kind}>
                                <input
                                  type="checkbox"
                                  disabled={readOnly}
                                  checked={draft.notify.events.includes(kind)}
                                  onChange={() => toggleNotifyEvent(kind)}
                                />
                                <span>{notifyEventLabel(kind)}</span>
                              </label>
                            ))}
                          </div>
                        </div>
                      </div>
                    </details>

                    <label className="ss-check-item ss-update-check">
                      <input
                        type="checkbox"
                        disabled={readOnly}
                        checked={!draft.disableUpdateCheck}
                        onChange={(e) =>
                          updateDraft((p) => ({ ...p, disableUpdateCheck: !e.target.checked }))
                        }
                      />
                      <span>{t('ssUpdateCheckLabel')}</span>
                    </label>
                  </div>
                </div>
              )}

              {section === 'tools' && (
                <div className="ss-stack">
                  <div className="tool-card">
                    <h3>{t('styleAnalysisTitle')}</h3>
                    <p>{t('styleAnalysisDesc')}</p>
                    <button
                      type="button"
                      className="button ghost"
                      disabled={readOnly}
                      onClick={() => void runTool(api.simulate, t('ssToolsAnalyzeDone'))}
                    >
                      {busy ? t('analyzingStyle') : t('btnAnalyzeStyle')}
                    </button>
                  </div>

                  <div className="tool-card">
                    <h3>{t('diagnosticsTitle')}</h3>
                    {unsyncedChaptersCount > 0 && (
                      <p className="ss-unsynced-note" role="status">
                        {t('ssToolsUnsyncedNotice').replace('{count}', String(unsyncedChaptersCount))}
                      </p>
                    )}
                    <div className="ss-tools-actions">
                      <button
                        type="button"
                        className="button ghost"
                        disabled={busy}
                        onClick={() => void runTool(async () => setDiagnostics(await api.diagnostics()), t('ssToolsDiagDone'))}
                      >
                        {t('btnRunDiagnostics')}
                      </button>
                      {unsyncedChaptersCount > 0 && (
                        <button
                          type="button"
                          className="button ghost"
                          disabled={readOnly}
                          data-testid="btn-sync-revisions"
                          onClick={() => void runTool(api.syncRevisions, t('ssToolsSyncDone'))}
                        >
                          {t('btnSyncRevisions')}
                        </button>
                      )}
                    </div>

                    {diagnostics && (
                      <div className="diagnostics-structured">
                        <span className="eyebrow">{t('diagnosticsOverview')}</span>
                        <div className="diag-stats-grid">
                          <span>{t('ssDiagChapters')}: <b>{diagnostics.Stats.CompletedChapters}/{diagnostics.Stats.TotalChapters}</b></span>
                          <span>{t('ssDiagAvgWords')}: <b>{diagnostics.Stats.AvgWordsPerCh}</b></span>
                          <span>{t('ssDiagReviews')}: <b>{diagnostics.Stats.ReviewCount}</b></span>
                          <span>{t('ssDiagRewrites')}: <b>{diagnostics.Stats.RewriteCount}</b></span>
                          <span>{t('ssDiagForeshadowOpen')}: <b>{diagnostics.Stats.ForeshadowOpen}</b></span>
                          <span>{t('ssDiagForeshadowStale')}: <b>{diagnostics.Stats.ForeshadowStale}</b></span>
                        </div>

                        <span className="eyebrow">{t('diagnosticsFindings')} ({diagnostics.Findings?.length || 0})</span>
                        {!diagnostics.Findings?.length ? (
                          <p className="muted-copy">{t('diagnosticsNoFindings')}</p>
                        ) : (
                          <div className="issues-list">
                            {diagnostics.Findings.map((f, idx) => {
                              const view = localizeDiagnosticFinding(f, lang)
                              return (
                                <div className={`issue-card ${f.Severity}`} key={idx}>
                                  <div className="issue-head">
                                    <span className={`badge-pill ${f.Severity === 'critical' || f.Severity === 'error' ? 'danger' : f.Severity === 'warning' ? 'accent' : 'muted'}`}>
                                      {view.severityLabel} · {view.ruleLabel}
                                    </span>
                                    <small>{view.categoryLabel}</small>
                                  </div>
                                  <p><b>{view.title}</b></p>
                                  {view.evidence && <small>{view.evidence}</small>}
                                  {view.suggestion && <small>{view.suggestion}</small>}
                                </div>
                              )
                            })}
                          </div>
                        )}

                        <details style={{ marginTop: 12 }}>
                          <summary>{t('rawDiagnosticJSON')}</summary>
                          <pre className="diagnostic-report">{JSON.stringify(diagnostics, null, 2)}</pre>
                        </details>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {error && <p className="form-error ss-feedback" role="alert">{error}</p>}
              {statusMsg && !error && <p className="status-msg ss-feedback" role="status">{statusMsg}</p>}
            </div>
          </div>

          <footer className="ss-footer">
            <span className={`ss-dirty-status ${diff?.isDirty ? 'is-dirty' : ''}`} data-testid="settings-dirty-status">
              {dirtyText}
            </span>
            <div className="ss-footer-actions">
              <button type="button" className="button ghost" disabled={busy} onClick={requestClose}>
                {t('ssBtnCancel')}
              </button>
              <button
                type="button"
                className="button primary"
                disabled={busy || !diff?.isDirty}
                data-testid="settings-save-btn"
                onClick={() => void saveAll(false)}
              >
                {busy ? t('ssBtnSaving') : t('ssBtnSaveChanges')}
              </button>
            </div>
          </footer>

          {showUnsavedPrompt && (
            <div className="ss-confirm-overlay" role="alertdialog" aria-modal="true" aria-label={t('ssUnsavedTitle')}>
              <div className="ss-confirm-card">
                <h4>{t('ssUnsavedTitle')}</h4>
                <p>{t('ssUnsavedBody').replace('{count}', String(diff?.dirtyCount || 0))}</p>
                <div className="ss-confirm-actions">
                  <button
                    ref={unsavedBackBtnRef}
                    type="button"
                    className="button ghost"
                    onClick={() => setShowUnsavedPrompt(false)}
                  >
                    {t('ssUnsavedBack')}
                  </button>
                  <button type="button" className="button ghost ss-danger-text" onClick={onClose}>
                    {t('ssUnsavedDiscard')}
                  </button>
                  <button
                    type="button"
                    className="button primary"
                    disabled={busy}
                    onClick={() => void saveAll(true)}
                  >
                    {t('ssUnsavedSave')}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
