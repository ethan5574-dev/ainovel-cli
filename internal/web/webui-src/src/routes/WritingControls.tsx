import { useEffect, useState } from 'react'
import * as api from '../api/client'
import type { ModelConfiguration, UISnapshot, WritingSettings } from '../api/types'
import { useI18n } from '../i18n/useI18n'
import { useSnapshot } from '../state/sseHooks'

const languages = { auto: 'Auto — follow creative brief', vi: 'Tiếng Việt', en: 'English', zh: '中文', ja: '日本語', ko: '한국어', fr: 'Français', de: 'Deutsch', es: 'Español' }
const roles = ['architect', 'writer', 'editor', 'import_segment', 'import_analyze', 'import_synthesize']
const levels = ['', 'off', 'low', 'medium', 'high', 'xhigh', 'max']

export function WritingControls({ advanced = false, snapshot: initial }: { advanced?: boolean; snapshot?: UISnapshot | null }) {
  const { t } = useI18n()
  const live = useSnapshot()
  const snapshot = initial || live
  const [settings, setSettings] = useState<WritingSettings | null>(null)
  const [models, setModels] = useState<ModelConfiguration | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [fallbacks, setFallbacks] = useState('{}')
  const [diagnostics, setDiagnostics] = useState<unknown>(null)
  useEffect(() => {
    Promise.all([api.getWritingSettings(), api.getModelConfiguration()]).then(([value, config]) => {
      setSettings(value); setModels(config)
      setFallbacks(JSON.stringify(Object.fromEntries(Object.entries(value.roles).filter(([, role]) => role.fallbacks?.length).map(([name, role]) => [name, role.fallbacks])), null, 2))
    }).catch((error) => setNotice(String(error)))
  }, [])
  async function act(task: () => Promise<unknown>, message: string) {
    setBusy(true); setNotice('')
    try { await task(); setNotice(message) } catch (error) { setNotice(error instanceof Error ? error.message : String(error)) } finally { setBusy(false) }
  }
  if (!settings) return <section className="writing-controls">{notice || 'Loading writing settings…'}</section>
  const locked = busy || Boolean(snapshot?.IsRunning)
  const update = (patch: Partial<WritingSettings>) => setSettings({ ...settings, ...patch })
  const providerModels = (provider: string) => models?.Providers.find((item) => item.Name === provider)?.Models || []
  return <section className="writing-controls stack-form">
    <div className="section-title"><span>{t('writingPreferences')}</span><small>{snapshot?.IsRunning ? t('pauseToEdit') : t('applyBeforeWriting')}</small></div>
    <div className="form-row">
      <label>{t('storyLanguage')}<select disabled={locked} value={settings.language || 'auto'} onChange={(event) => update({ language: event.target.value })}>{Object.entries(languages).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select></label>
      <label>{t('writingStyle')}<select disabled={locked} value={settings.style} onChange={(event) => update({ style: event.target.value })}>{settings.styles?.map((style) => <option key={style}>{style}</option>)}</select></label>
    </div>
    <label>{t('chapterAdvancement')}<select disabled={busy} value={snapshot?.AdvanceMode || 'auto'} onChange={(event) => void act(() => api.setReviewMode(event.target.value as api.AdvanceMode), 'Chapter advancement updated.')}><option value="auto">{t('advanceAutoOpt')}</option><option value="review">{t('advanceReviewOpt')}</option></select></label>
    {snapshot?.HasAdvanceHold && <div className="notice"><span>{snapshot.AdvanceHoldReason || t('waitingApproval')}</span><button disabled={busy} onClick={() => void act(api.advanceNext, 'Next chapter permitted.')}>{t('btnApproveNext')}</button></div>}
    {advanced && <>
      <div className="form-row"><label>{t('defaultReasoning')}<select value={settings.reasoningEffort} disabled={locked} onChange={(event) => update({ reasoningEffort: event.target.value })}>{levels.map((level) => <option key={level} value={level}>{level || t('inheritDefault')}</option>)}</select></label><label>{t('legacyContextWindow')}<input type="number" min="0" disabled={locked} value={settings.contextWindow || ''} placeholder="Automatic (model-specific preferred)" onChange={(event) => update({ contextWindow: Number(event.target.value) })} /></label></div>
      <details open><summary>{t('modelsByRole')}</summary><div className="role-settings">{roles.map((name) => {
        const role = settings.roles[name]
        const provider = role?.provider || models?.DefaultProvider || ''
        const model = role?.model || models?.DefaultModel || ''
        const change = (patch: Partial<NonNullable<typeof role>>) => update({ roles: { ...settings.roles, [name]: { ...(role || { provider, model }), ...patch } } })
        return <div className="role-setting" key={name}><b>{name.replaceAll('_', ' ')}</b><label className="check-label"><input type="checkbox" disabled={locked} checked={Boolean(role)} onChange={(event) => { if (event.target.checked) change({}); else { const next = { ...settings.roles }; delete next[name]; update({ roles: next }) } }} />{t('overrideDefault')}</label>{role && <div className="form-row"><label>Provider<select disabled={locked} value={provider} onChange={(event) => change({ provider: event.target.value, model: providerModels(event.target.value)[0]?.name || '' })}>{models?.Providers.map((item) => <option key={item.Name}>{item.Name}</option>)}</select></label><label>Model<select disabled={locked} value={model} onChange={(event) => change({ model: event.target.value })}>{[...new Set([model, ...providerModels(provider).map((item) => item.name)])].map((id) => <option key={id}>{id}</option>)}</select></label><label>{t('reasoning')}<select disabled={locked} value={role.reasoning_effort || ''} onChange={(event) => change({ reasoning_effort: event.target.value })}>{levels.map((level) => <option key={level} value={level}>{level || t('inheritDefault')}</option>)}</select></label></div>}</div>
      })}</div></details>
      <details><summary>{t('fallbackModelsTitle')}</summary><label>{t('fallbackPlaceholder')}<textarea disabled={locked} value={fallbacks} onChange={(event) => setFallbacks(event.target.value)} placeholder={'{"writer":[{"provider":"openrouter","model":"model-id"}]}'} /></label></details>
      <details open><summary>{t('budgetAndNotify')}</summary><div className="form-row"><label>{t('budgetLabel')}<input type="number" min="0" step="0.01" disabled={locked} value={settings.budget.book_usd || 0} onChange={(event) => update({ budget: { ...settings.budget, book_usd: Number(event.target.value) } })} /></label><label>{t('warnRatioLabel')}<input type="number" min="0.01" max="0.99" step="0.01" disabled={locked} value={settings.budget.warn_ratio || 0.8} onChange={(event) => update({ budget: { ...settings.budget, warn_ratio: Number(event.target.value) } })} /></label></div><label className="check-label"><input type="checkbox" disabled={locked} checked={Boolean(settings.budget.hard_stop)} onChange={(event) => update({ budget: { ...settings.budget, hard_stop: event.target.checked } })} />{t('hardStopLabel')}</label><label className="check-label"><input type="checkbox" disabled={locked} checked={settings.notify.enabled !== false} onChange={(event) => update({ notify: { ...settings.notify, enabled: event.target.checked } })} />{t('desktopNotifyLabel')}</label><label>{t('customNotifyCmd')}<input disabled={locked} value={settings.notify.command || ''} onChange={(event) => update({ notify: { ...settings.notify, command: event.target.value } })} /></label><label>{t('notifyEvents')}<input disabled={locked} value={settings.notify.events?.join(', ') || ''} onChange={(event) => update({ notify: { ...settings.notify, events: event.target.value.split(',').map((value) => value.trim()).filter(Boolean) } })} /></label></details>
      <label className="check-label"><input type="checkbox" disabled={locked} checked={settings.disableUpdateCheck} onChange={(event) => update({ disableUpdateCheck: event.target.checked })} />{t('disableUpdateCheck')}</label>
      <details><summary>{t('styleAnalysisTitle')}</summary><p>{t('styleAnalysisDesc')}</p><button className="button ghost" disabled={locked} onClick={() => void act(api.simulate, 'Style profile generated. Future writing will use it.')}>{busy ? t('analyzingStyle') : t('btnAnalyzeStyle')}</button></details>
      <details><summary>{t('diagnosticsTitle')}</summary><div className="modal-actions"><button className="button ghost" disabled={busy} onClick={() => void act(async () => setDiagnostics(await api.diagnostics()), 'Diagnostics ready.')}>{t('btnRunDiagnostics')}</button><button className="button ghost" disabled={locked} onClick={() => void act(api.syncRevisions, 'Edited chapters synchronized with story memory.')}>{t('btnSyncRevisions')}</button></div>{diagnostics !== null && <pre className="diagnostic-report">{JSON.stringify(diagnostics, null, 2)}</pre>}</details>
    </>}
    {notice && <p role="status">{notice}</p>}
    <div className="modal-actions"><button className="button primary" disabled={locked} onClick={() => void act(async () => {
      const candidate = { ...settings, roles: structuredClone(settings.roles) }
      if (advanced) {
        const parsed: unknown = JSON.parse(fallbacks)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Fallbacks must be a JSON object.')
        for (const [name, list] of Object.entries(parsed)) {
          if (!candidate.roles[name]) throw new Error(`Enable the ${name} role override before adding fallbacks.`)
          if (!Array.isArray(list) || list.some((item) => !item || typeof item.provider !== 'string' || typeof item.model !== 'string')) throw new Error('Each fallback must contain provider and model strings.')
        }
        for (const [name, role] of Object.entries(candidate.roles)) role.fallbacks = (parsed as Record<string, { provider: string; model: string }[]>)[name] || []
      }
      setSettings(await api.saveWritingSettings(candidate))
    }, 'Writing preferences saved. Existing chapters are preserved.')}>{busy ? t('savingPreferences') : t('btnSavePreferences')}</button></div>
  </section>
}
