import type {
  ModelConfiguration,
  WritingSettings,
} from '../api/types'

export type SettingsSection = 'story' | 'models' | 'providers' | 'budget' | 'tools'

export const SETTINGS_ROLES = [
  'architect',
  'writer',
  'editor',
  'import_segment',
  'import_analyze',
  'import_synthesize',
] as const

export interface DraftModelItem {
  id: string
  originName: string
  name: string
  context_window: number
  json_schema?: boolean
}

export interface DraftProviderItem {
  name: string
  isNew: boolean
  type: string
  api: string
  baseURL: string
  models: DraftModelItem[]
  hasAPIKey: boolean
  apiKeyHint: string
  requiresAPIKey: boolean
  apiKeyAction: 'keep' | 'replace' | 'clear'
  apiKey: string
}

export interface DraftRoleFallback {
  provider: string
  model: string
}

export interface DraftRoleItem {
  provider: string
  model: string
  reasoning_effort: string
  fallbacks: DraftRoleFallback[]
}

export interface ModelReassignment {
  fromProvider: string
  fromModel: string
  toProvider: string
  toModel: string
}

export interface SettingsDraft {
  advanceMode: 'auto' | 'review'
  stopAfterRevision: boolean
  bookLanguage: string
  style: string

  activeProvider: string
  activeModel: string
  reasoningEffort: string
  roles: Record<string, DraftRoleItem>

  providers: Record<string, DraftProviderItem>
  contextWindow: number

  budget: { book_usd: number; warn_ratio: number; hard_stop: boolean }
  notify: { enabled: boolean; command: string; events: string[] }
  disableUpdateCheck: boolean

  reassignments: ModelReassignment[]
}

export interface ApplyProviderPayload {
  provider: string
  type: string
  api: string
  baseURL: string
  models: { name: string; context_window?: number; json_schema?: boolean }[]
  renames?: { from: string; to: string }[]
  apiKeyAction: 'keep' | 'replace' | 'clear'
  apiKey?: string
}

export interface ApplySettingsPayload {
  advanceMode?: 'auto' | 'review'
  bookLanguage?: string
  style?: string
  reasoningEffort?: string
  contextWindow?: number
  defaultSelection?: { provider: string; model: string }
  roles?: Record<string, {
    provider: string
    model: string
    reasoning_effort?: string
    fallbacks?: DraftRoleFallback[]
  }>
  budget?: { book_usd: number; warn_ratio: number; hard_stop: boolean }
  notify?: { enabled: boolean; command: string; events: string[] }
  disableUpdateCheck?: boolean
  providers?: ApplyProviderPayload[]
  reassignments?: ModelReassignment[]
}

export interface SettingsDiff {
  isDirty: boolean
  dirtyCount: number
  dirtySections: SettingsSection[]
  changedFields: string[]
  hasNonRunningChanges: boolean
  stopAfterRevisionChanged: boolean
  payload: ApplySettingsPayload
}

export interface SettingsValidationIssue {
  section: SettingsSection
  field: string
  code: string
  message: string
}

function normalizeLanguage(value?: string): string {
  const trimmed = (value || '').trim()
  return trimmed === '' ? 'auto' : trimmed
}

function normalizeAdvanceMode(value?: string): 'auto' | 'review' {
  return value === 'review' ? 'review' : 'auto'
}

export function createSettingsDraft(
  ws: WritingSettings,
  mc: ModelConfiguration,
  advanceMode: string | undefined,
  stopAfterRevision: boolean,
): SettingsDraft {
  const providers: Record<string, DraftProviderItem> = {}
  for (const p of mc.Providers) {
    providers[p.Name] = {
      name: p.Name,
      isNew: false,
      type: (p.Type || '').trim().toLowerCase(),
      api: (p.API || '').trim().toLowerCase(),
      baseURL: (p.BaseURL || '').trim(),
      models: p.Models.map((m, idx) => ({
        id: `${p.Name}::${m.name}::${idx}`,
        originName: m.name,
        name: m.name,
        context_window: m.context_window || 0,
        ...(m.json_schema !== undefined ? { json_schema: m.json_schema } : {}),
      })),
      hasAPIKey: p.HasAPIKey,
      apiKeyHint: p.APIKeyHint,
      requiresAPIKey: p.RequiresAPIKey,
      apiKeyAction: 'keep',
      apiKey: '',
    }
  }

  const roles: Record<string, DraftRoleItem> = {}
  for (const [name, role] of Object.entries(ws.roles || {})) {
    roles[name] = {
      provider: (role.provider || '').trim(),
      model: (role.model || '').trim(),
      reasoning_effort: (role.reasoning_effort || '').trim(),
      fallbacks: (role.fallbacks || []).map((fb) => ({
        provider: (fb.provider || '').trim(),
        model: (fb.model || '').trim(),
      })),
    }
  }

  return {
    advanceMode: normalizeAdvanceMode(advanceMode),
    stopAfterRevision: Boolean(stopAfterRevision),
    bookLanguage: normalizeLanguage(ws.bookLanguage || ws.language),
    style: (ws.style || 'default').trim() || 'default',

    activeProvider: (mc.DefaultProvider || '').trim(),
    activeModel: (mc.DefaultModel || '').trim(),
    reasoningEffort: (ws.reasoningEffort || '').trim(),
    roles,

    providers,
    contextWindow: ws.contextWindow || 0,

    budget: {
      book_usd: ws.budget?.book_usd || 0,
      warn_ratio: ws.budget?.warn_ratio || 0.8,
      hard_stop: Boolean(ws.budget?.hard_stop),
    },
    notify: {
      enabled: ws.notify?.enabled !== false,
      command: ws.notify?.command || '',
      events: [...(ws.notify?.events || [])].map((e) => e.trim()).filter(Boolean),
    },
    disableUpdateCheck: Boolean(ws.disableUpdateCheck),
    reassignments: [],
  }
}

export function cloneSettingsDraft(draft: SettingsDraft): SettingsDraft {
  return structuredClone(draft)
}

export function computeProviderRenames(provider: DraftProviderItem): { from: string; to: string }[] {
  const renames: { from: string; to: string }[] = []
  for (const m of provider.models) {
    if (!m.originName) continue
    const next = m.name.trim()
    if (next && next !== m.originName) {
      renames.push({ from: m.originName, to: next })
    }
  }
  return renames
}

/**
 * Resolves a stored provider/model reference through any pending in-draft rename
 * so Section B stays readable while the user types in Section C without breaking
 * reference identity or revert detection.
 */
export function resolveDraftModelName(draft: SettingsDraft, providerName: string, modelName: string): string {
  const prov = draft.providers[providerName]
  if (!prov) return modelName
  const match = prov.models.find((m) => m.originName === modelName)
  if (!match) return modelName
  const trimmed = match.name.trim()
  return trimmed || modelName
}

function normalizeModelsForCompare(provider: DraftProviderItem) {
  return provider.models.map((m) => ({
    originName: m.originName,
    name: m.name.trim(),
    context_window: m.context_window || 0,
    json_schema: m.json_schema,
  }))
}

function isProviderChanged(orig: DraftProviderItem | undefined, curr: DraftProviderItem): boolean {
  if (!orig) return true
  if (orig.type !== curr.type.trim().toLowerCase()) return true
  if (orig.api !== curr.api.trim().toLowerCase()) return true
  if (orig.baseURL !== curr.baseURL.trim()) return true
  if (curr.apiKeyAction === 'replace') return true
  if (curr.apiKeyAction === 'clear' && orig.hasAPIKey) return true
  const a = normalizeModelsForCompare(orig)
  const b = normalizeModelsForCompare(curr)
  if (a.length !== b.length) return true
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].name !== b[i].name ||
      a[i].context_window !== b[i].context_window ||
      a[i].json_schema !== b[i].json_schema
    ) {
      return true
    }
  }
  return false
}

function normalizeRolesForCompare(roles: Record<string, DraftRoleItem>) {
  const entries = Object.keys(roles)
    .sort()
    .map((key) => {
      const r = roles[key]
      return [
        key,
        {
          provider: r.provider.trim(),
          model: r.model.trim(),
          reasoning_effort: r.reasoning_effort.trim(),
          fallbacks: r.fallbacks.map((fb) => ({
            provider: fb.provider.trim(),
            model: fb.model.trim(),
          })),
        },
      ] as const
    })
  return JSON.stringify(entries)
}

function normalizeEvents(events: string[]): string[] {
  return events.map((e) => e.trim()).filter(Boolean)
}

/**
 * Pure diff between the original snapshot and the current draft.
 * Produces only changed sections so saving one section never overwrites others (Rule 5),
 * and reverting any edit returns isDirty = false (S4).
 */
export function diffSettingsDraft(origin: SettingsDraft, draft: SettingsDraft): SettingsDiff {
  const dirtySections = new Set<SettingsSection>()
  const changedFields: string[] = []
  const payload: ApplySettingsPayload = {}

  let hasNonRunningChanges = false
  let stopAfterRevisionChanged = false

  // Section A: Truyện này
  if (origin.advanceMode !== draft.advanceMode) {
    dirtySections.add('story')
    changedFields.push('advanceMode')
    payload.advanceMode = draft.advanceMode
  }
  if (origin.stopAfterRevision !== draft.stopAfterRevision) {
    dirtySections.add('story')
    changedFields.push('stopAfterRevision')
    stopAfterRevisionChanged = true
  }
  if (origin.bookLanguage !== draft.bookLanguage) {
    dirtySections.add('story')
    changedFields.push('bookLanguage')
    payload.bookLanguage = draft.bookLanguage
    hasNonRunningChanges = true
  }
  if (origin.style !== draft.style) {
    dirtySections.add('story')
    changedFields.push('style')
    payload.style = draft.style
    hasNonRunningChanges = true
  }

  // Section B: Mô hình AI
  if (
    origin.activeProvider !== draft.activeProvider.trim() ||
    origin.activeModel !== draft.activeModel.trim()
  ) {
    dirtySections.add('models')
    changedFields.push('defaultSelection')
    const activeProv = draft.activeProvider.trim()
    const rawActiveModel = draft.activeModel.trim()
    payload.defaultSelection = {
      provider: activeProv,
      model: rawActiveModel ? resolveDraftModelName(draft, activeProv, rawActiveModel) : '',
    }
    hasNonRunningChanges = true
  }
  if (origin.reasoningEffort !== draft.reasoningEffort.trim()) {
    dirtySections.add('models')
    changedFields.push('reasoningEffort')
    payload.reasoningEffort = draft.reasoningEffort.trim()
    hasNonRunningChanges = true
  }
  if (normalizeRolesForCompare(origin.roles) !== normalizeRolesForCompare(draft.roles)) {
    dirtySections.add('models')
    changedFields.push('roles')
    const outRoles: NonNullable<ApplySettingsPayload['roles']> = {}
    for (const [name, role] of Object.entries(draft.roles)) {
      const rProv = role.provider.trim()
      const rModel = role.model.trim()
      const cleaned: NonNullable<ApplySettingsPayload['roles']>[string] = {
        provider: rProv,
        model: rModel ? resolveDraftModelName(draft, rProv, rModel) : '',
      }
      if (role.reasoning_effort.trim()) {
        cleaned.reasoning_effort = role.reasoning_effort.trim()
      }
      if (role.fallbacks.length > 0) {
        cleaned.fallbacks = role.fallbacks.map((fb) => {
          const fbProv = fb.provider.trim()
          const fbModel = fb.model.trim()
          return {
            provider: fbProv,
            model: fbModel ? resolveDraftModelName(draft, fbProv, fbModel) : '',
          }
        })
      }
      outRoles[name] = cleaned
    }
    payload.roles = outRoles
    hasNonRunningChanges = true
  }

  // Section C: Nhà cung cấp & API key
  const changedProviders: ApplyProviderPayload[] = []
  for (const name of Object.keys(draft.providers).sort()) {
    const curr = draft.providers[name]
    const orig = origin.providers[name]
    if (!isProviderChanged(orig, curr)) continue
    const renames = computeProviderRenames(curr)
    const item: ApplyProviderPayload = {
      provider: curr.name.trim(),
      type: curr.type.trim().toLowerCase(),
      api: curr.api.trim().toLowerCase(),
      baseURL: curr.baseURL.trim(),
      models: curr.models.map((m) => {
        const entry: ApplyProviderPayload['models'][number] = {
          name: m.name.trim(),
        }
        if (m.context_window > 0) entry.context_window = m.context_window
        if (m.json_schema !== undefined) entry.json_schema = m.json_schema
        return entry
      }),
      apiKeyAction: curr.apiKeyAction,
    }
    if (renames.length > 0) item.renames = renames
    if (curr.apiKeyAction === 'replace') item.apiKey = curr.apiKey.trim()
    changedProviders.push(item)
    dirtySections.add('providers')
    changedFields.push(`provider:${name}`)
    hasNonRunningChanges = true
  }
  if (changedProviders.length > 0) {
    payload.providers = changedProviders
  }

  if (draft.reassignments.length > 0) {
    const activeReassignments = draft.reassignments.filter((ra) => {
      const prov = draft.providers[ra.fromProvider]
      if (!prov) return false
      const stillPresent = prov.models.some(
        (m) => m.originName === ra.fromModel || m.name.trim() === ra.fromModel,
      )
      return !stillPresent
    })
    if (activeReassignments.length > 0) {
      payload.reassignments = activeReassignments.map((ra) => ({
        fromProvider: ra.fromProvider,
        fromModel: ra.fromModel,
        toProvider: ra.toProvider,
        toModel: resolveDraftModelName(draft, ra.toProvider, ra.toModel),
      }))
      dirtySections.add('providers')
      changedFields.push('reassignments')
      hasNonRunningChanges = true
    }
  }

  if ((origin.contextWindow || 0) !== (draft.contextWindow || 0)) {
    dirtySections.add('providers')
    changedFields.push('contextWindow')
    payload.contextWindow = draft.contextWindow || 0
    hasNonRunningChanges = true
  }

  // Section D: Ngân sách & thông báo
  if (
    origin.budget.book_usd !== draft.budget.book_usd ||
    origin.budget.warn_ratio !== draft.budget.warn_ratio ||
    origin.budget.hard_stop !== draft.budget.hard_stop
  ) {
    dirtySections.add('budget')
    changedFields.push('budget')
    payload.budget = {
      book_usd: draft.budget.book_usd,
      warn_ratio: draft.budget.warn_ratio,
      hard_stop: draft.budget.hard_stop,
    }
    hasNonRunningChanges = true
  }

  const origEvents = normalizeEvents(origin.notify.events)
  const currEvents = normalizeEvents(draft.notify.events)
  if (
    origin.notify.enabled !== draft.notify.enabled ||
    origin.notify.command.trim() !== draft.notify.command.trim() ||
    JSON.stringify(origEvents) !== JSON.stringify(currEvents)
  ) {
    dirtySections.add('budget')
    changedFields.push('notify')
    payload.notify = {
      enabled: draft.notify.enabled,
      command: draft.notify.command.trim(),
      events: currEvents,
    }
    hasNonRunningChanges = true
  }

  if (origin.disableUpdateCheck !== draft.disableUpdateCheck) {
    dirtySections.add('budget')
    changedFields.push('disableUpdateCheck')
    payload.disableUpdateCheck = draft.disableUpdateCheck
    hasNonRunningChanges = true
  }

  return {
    isDirty: changedFields.length > 0,
    dirtyCount: changedFields.length,
    dirtySections: [...dirtySections],
    changedFields,
    hasNonRunningChanges,
    stopAfterRevisionChanged,
    payload,
  }
}

/** Switching active provider leaves activeModel empty so the user picks explicitly (L6). */
export function switchActiveProvider(draft: SettingsDraft, nextProvider: string): SettingsDraft {
  const cleaned = nextProvider.trim()
  if (cleaned === draft.activeProvider) return draft
  return {
    ...draft,
    activeProvider: cleaned,
    activeModel: '',
  }
}

/** Returns all active references to (providerName, modelName) in the current draft. */
export function modelReferencesInDraft(
  draft: SettingsDraft,
  providerName: string,
  modelName: string,
): string[] {
  const refs: string[] = []
  if (draft.activeProvider === providerName && draft.activeModel === modelName) {
    refs.push('default')
  }
  for (const [role, rc] of Object.entries(draft.roles)) {
    if (rc.provider === providerName && rc.model === modelName) {
      refs.push(role)
    }
    rc.fallbacks.forEach((fb, i) => {
      if (fb.provider === providerName && fb.model === modelName) {
        refs.push(`${role} fallback[${i}]`)
      }
    })
  }
  return refs.sort()
}

/**
 * Deletes a model from a provider draft and migrates any references to a replacement target.
 * Caller should check `modelReferencesInDraft` first when replacement is not provided.
 */
export function removeModelWithReplacement(
  draft: SettingsDraft,
  providerName: string,
  modelId: string,
  replacement?: { provider: string; model: string },
): SettingsDraft {
  const prov = draft.providers[providerName]
  if (!prov) return draft
  const target = prov.models.find((m) => m.id === modelId)
  if (!target) return draft

  const next = cloneSettingsDraft(draft)
  const nextProv = next.providers[providerName]
  nextProv.models = nextProv.models.filter((m) => m.id !== modelId)

  const oldRefName = target.originName || target.name.trim()
  if (replacement && oldRefName) {
    if (next.activeProvider === providerName && next.activeModel === oldRefName) {
      next.activeProvider = replacement.provider
      next.activeModel = replacement.model
    }
    for (const rc of Object.values(next.roles)) {
      if (rc.provider === providerName && rc.model === oldRefName) {
        rc.provider = replacement.provider
        rc.model = replacement.model
      }
      for (const fb of rc.fallbacks) {
        if (fb.provider === providerName && fb.model === oldRefName) {
          fb.provider = replacement.provider
          fb.model = replacement.model
        }
      }
    }
    if (target.originName) {
      next.reassignments.push({
        fromProvider: providerName,
        fromModel: target.originName,
        toProvider: replacement.provider,
        toModel: replacement.model,
      })
    }
  }
  return next
}

/** Builds a draft payload for testing the currently selected active model from Section B (L5). */
export function buildActiveModelTestPayload(draft: SettingsDraft) {
  const prov = draft.providers[draft.activeProvider]
  if (!prov) return null
  const resolvedModel = resolveDraftModelName(draft, draft.activeProvider, draft.activeModel.trim())
  if (!resolvedModel) return null
  return {
    provider: prov.name.trim(),
    type: prov.type.trim().toLowerCase(),
    api: prov.api.trim().toLowerCase(),
    baseURL: prov.baseURL.trim(),
    models: prov.models.map((m) => ({
      name: m.name.trim(),
      ...(m.context_window > 0 ? { context_window: m.context_window } : {}),
      ...(m.json_schema !== undefined ? { json_schema: m.json_schema } : {}),
    })),
    apiKeyAction: prov.apiKeyAction,
    ...(prov.apiKeyAction === 'replace' ? { apiKey: prov.apiKey.trim() } : {}),
    testModel: resolvedModel,
  }
}

/** Client-side pre-flight validation matching backend rules (Rule 4). */
export function validateSettingsDraft(
  origin: SettingsDraft,
  draft: SettingsDraft,
  options: { isRunning: boolean },
): SettingsValidationIssue[] {
  const diff = diffSettingsDraft(origin, draft)
  const issues: SettingsValidationIssue[] = []

  if (options.isRunning && diff.hasNonRunningChanges) {
    issues.push({
      section: 'story',
      field: 'engine',
      code: 'engine_running',
      message: 'Pause writing before changing these settings.',
    })
    return issues
  }

  // Only validate active selection if user changed it or models section is dirty
  if (diff.payload.defaultSelection) {
    if (!draft.activeProvider.trim()) {
      issues.push({
        section: 'models',
        field: 'activeProvider',
        code: 'provider_required',
        message: 'Select an active provider.',
      })
    }
    if (!draft.activeModel.trim()) {
      issues.push({
        section: 'models',
        field: 'activeModel',
        code: 'model_required',
        message: 'Select a model for the active provider.',
      })
    }
  }

  // Validate roles if changed
  if (diff.payload.roles) {
    for (const [role, rc] of Object.entries(draft.roles)) {
      if (!rc.provider.trim() || !rc.model.trim()) {
        issues.push({
          section: 'models',
          field: `role:${role}`,
          code: 'role_model_required',
          message: `Select both provider and model for ${role}.`,
        })
      }
      rc.fallbacks.forEach((fb, i) => {
        if (!fb.provider.trim() || !fb.model.trim()) {
          issues.push({
            section: 'models',
            field: `role:${role}:fallback:${i}`,
            code: 'fallback_model_required',
            message: `Select both provider and model for fallback #${i + 1} (${role}).`,
          })
        }
      })
    }
  }

  // Validate changed providers
  for (const pPayload of diff.payload.providers || []) {
    const prov = draft.providers[pPayload.provider]
    if (!prov) continue
    if (prov.models.length === 0) {
      issues.push({
        section: 'providers',
        field: `provider:${prov.name}:models`,
        code: 'models_required',
        message: `Configure at least one model for ${prov.name}.`,
      })
    }
    const seen = new Set<string>()
    prov.models.forEach((m, idx) => {
      const trimmed = m.name.trim()
      if (!trimmed) {
        issues.push({
          section: 'providers',
          field: `provider:${prov.name}:modelIndex:${idx}`,
          code: 'model_name_required',
          message: `Model name cannot be empty (${prov.name}).`,
        })
      } else if (seen.has(trimmed)) {
        issues.push({
          section: 'providers',
          field: `provider:${prov.name}:modelIndex:${idx}`,
          code: 'duplicate_model',
          message: `Duplicate model "${trimmed}" in ${prov.name}.`,
        })
      } else {
        seen.add(trimmed)
      }
      if (m.context_window < 0) {
        issues.push({
          section: 'providers',
          field: `provider:${prov.name}:modelIndex:${idx}`,
          code: 'invalid_context_window',
          message: `Context window cannot be negative (${trimmed}).`,
        })
      }
    })
    if (prov.apiKeyAction === 'replace' && !prov.apiKey.trim()) {
      issues.push({
        section: 'providers',
        field: `provider:${prov.name}:apiKey`,
        code: 'api_key_required',
        message: `Enter an API key or keep the current key (${prov.name}).`,
      })
    }
    const missingKey =
      prov.requiresAPIKey &&
      (prov.apiKeyAction === 'clear' || (!prov.hasAPIKey && prov.apiKeyAction !== 'replace'))
    if (missingKey) {
      issues.push({
        section: 'providers',
        field: `provider:${prov.name}:apiKey`,
        code: 'api_key_required',
        message: `Provider ${prov.name} requires an API key.`,
      })
    }

    // Deleted models still referenced without replacement
    const origProv = origin.providers[prov.name]
    if (origProv) {
      const renames = new Set(computeProviderRenames(prov).map((r) => r.from))
      for (const om of origProv.models) {
        const stillThere = prov.models.some((m) => m.originName === om.originName || m.name.trim() === om.originName)
        if (stillThere || renames.has(om.originName)) continue
        const refs = modelReferencesInDraft(draft, prov.name, om.originName)
        if (refs.length > 0) {
          issues.push({
            section: 'providers',
            field: `provider:${prov.name}:model:${om.originName}`,
            code: 'model_in_use',
            message: `Model "${om.originName}" is still referenced by ${refs.join(', ')}.`,
          })
        }
      }
    }
  }

  if (draft.contextWindow < 0) {
    issues.push({
      section: 'providers',
      field: 'contextWindow',
      code: 'invalid_context_window',
      message: 'Context window must be nonnegative.',
    })
  }

  if (draft.budget.book_usd < 0) {
    issues.push({
      section: 'budget',
      field: 'budget.book_usd',
      code: 'invalid_budget',
      message: 'Budget limit cannot be negative.',
    })
  }
  if (draft.budget.book_usd > 0 && (draft.budget.warn_ratio < 0.01 || draft.budget.warn_ratio > 0.99)) {
    issues.push({
      section: 'budget',
      field: 'budget.warn_ratio',
      code: 'invalid_warn_ratio',
      message: 'Warning threshold must be between 1% and 99%.',
    })
  }

  return issues
}

/** Collects all selectable { provider, model, label } options across the current draft. */
export function collectAllDraftModels(draft: SettingsDraft): { provider: string; model: string; label: string }[] {
  const out: { provider: string; model: string; label: string }[] = []
  for (const name of Object.keys(draft.providers).sort()) {
    const prov = draft.providers[name]
    for (const m of prov.models) {
      const trimmed = m.name.trim()
      if (!trimmed) continue
      out.push({ provider: name, model: trimmed, label: `${name} / ${trimmed}` })
    }
  }
  return out
}

/** Converts a field key returned by the backend into the matching SettingsSection. */
export function sectionForErrorField(field?: string, code?: string): SettingsSection | null {
  if (!field && !code) return null
  if (field === 'advanceMode' || field === 'bookLanguage' || field === 'style') return 'story'
  if (field === 'activeProvider' || field === 'activeModel' || field === 'reasoningEffort' || field?.startsWith('role:')) return 'models'
  if (field === 'contextWindow' || field?.startsWith('provider:')) return 'providers'
  if (field?.startsWith('budget.') || field?.startsWith('notify.')) return 'budget'
  if (code === 'model_in_use' || code === 'duplicate_model' || code === 'model_name_required' || code === 'api_key_required') return 'providers'
  if (code === 'model_required' || code === 'role_model_required' || code === 'fallback_model_required') return 'models'
  if (code === 'invalid_budget' || code === 'invalid_warn_ratio') return 'budget'
  return null
}
