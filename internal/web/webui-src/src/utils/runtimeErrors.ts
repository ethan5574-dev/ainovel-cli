// Pure, dependency-free detector and translator for AI stop alerts (spec §3.6, N19).
// Kept free of React/DOM imports and TS enums so Node 24 can import and test it directly.

const ZERO_TIME = '0001-01-01T00:00:00Z'
const PROTOCOL_NAMES = new Set(['openai', 'anthropic', 'gemini'])

export type RuntimeStopAlertKind = 'budget' | 'quota' | 'auth' | 'rate_limit' | 'error'
export type RuntimeStopActionTarget = 'settings-budget' | 'settings-models' | 'resume'

export interface RuntimeAlertSnapshot {
  IsRunning?: boolean
  Provider?: string
  BudgetLimitUSD?: number
  TotalCostUSD?: number
  ServerStartedAt?: string
}

export interface RuntimeAlertEvent {
  ID?: string
  Category?: string
  Time?: string
  FinishedAt?: string
  Failed?: boolean
  Kind?: string
  Summary?: string
  Detail?: string
}

export interface RuntimeStopAlert {
  kind: RuntimeStopAlertKind
  title: string
  detail?: string
  stale?: boolean
  eventKey?: string
  occurredAt?: string
  actionLabel: string
  actionTarget: RuntimeStopActionTarget
}

function extractErrorProvider(raw: string): string {
  const match = raw.match(/\[[^\]]*,\s*([^,\]]+)\]\s*$/)
  return match ? match[1].trim() : ''
}

function resolveDisplayProvider(
  raw: string,
  snapshotProvider: string,
  configuredProviders?: string[],
): string {
  const hasConfigured = Boolean(configuredProviders && configuredProviders.length > 0)
  const findConfigured = (candidate: string): string => {
    if (!candidate || !hasConfigured) return ''
    const lower = candidate.toLowerCase()
    return configuredProviders!.find((name) => name.toLowerCase() === lower) || ''
  }

  const extracted = extractErrorProvider(raw)
  if (extracted) {
    if (hasConfigured) return findConfigured(extracted)
    return PROTOCOL_NAMES.has(extracted.toLowerCase()) ? '' : extracted
  }

  const snapName = snapshotProvider.trim()
  if (!snapName || PROTOCOL_NAMES.has(snapName.toLowerCase())) return ''
  if (hasConfigured) return findConfigured(snapName)
  return snapName
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function formatAlertTimestamp(iso: string | undefined, includeDate: boolean): string {
  if (!iso || iso === ZERO_TIME) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const hhmm = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
  if (!includeDate) return hhmm
  return `${hhmm}, ${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}`
}

function isBeforeServerStart(eventIso: string | undefined, serverStartedAt: string | undefined): boolean {
  if (!eventIso || eventIso === ZERO_TIME || !serverStartedAt || serverStartedAt === ZERO_TIME) {
    return false
  }
  const evMs = Date.parse(eventIso)
  const startMs = Date.parse(serverStartedAt)
  if (Number.isNaN(evMs) || Number.isNaN(startMs)) return false
  return evMs < startMs
}

export function detectRuntimeStopAlert(
  snapshot: RuntimeAlertSnapshot | null | undefined,
  events: RuntimeAlertEvent[],
  lang: 'vi' | 'en' = 'vi',
  configuredProviders?: string[],
): RuntimeStopAlert | null {
  if (!snapshot || snapshot.IsRunning) return null
  const vi = lang === 'vi'

  // Budget limit is current book state, never stale.
  const limit = snapshot.BudgetLimitUSD || 0
  const spent = snapshot.TotalCostUSD || 0
  if (limit > 0 && spent >= limit) {
    return {
      kind: 'budget',
      title: vi
        ? `Đã chạm giới hạn ${limit.toFixed(2)} USD`
        : `Reached budget limit of $${limit.toFixed(2)}`,
      actionLabel: vi ? 'Mở cài đặt ngân sách' : 'Open budget settings',
      actionTarget: 'settings-budget',
    }
  }

  // Scan from newest to oldest to find the latest finished DISPATCH event.
  // Never use TOOL failures (common during retries) or ERROR events (not persisted across reload).
  let latestDispatchIndex = -1
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i]
    if (ev.Category === 'DISPATCH' && ev.FinishedAt && ev.FinishedAt !== ZERO_TIME) {
      latestDispatchIndex = i
      break
    }
  }
  if (latestDispatchIndex === -1) return null

  const latestDispatch = events[latestDispatchIndex]
  if (!latestDispatch.Failed) return null

  const kind = (latestDispatch.Kind || '').toLowerCase()
  const raw = (latestDispatch.Detail || latestDispatch.Summary || '').trim()

  // Ignore user-initiated manual pauses/cancellations.
  if (kind === 'canceled' || /context canceled|operation was canceled|cancelled|aborted/i.test(raw)) {
    return null
  }
  for (let i = latestDispatchIndex + 1; i < events.length; i++) {
    const ev = events[i]
    if (ev.Category === 'SYSTEM') {
      const s = ev.Summary || ''
      if (s.includes('用户手动暂停') || /manual pause|paused manually/i.test(s)) {
        return null
      }
    }
  }

  const eventIso = latestDispatch.FinishedAt || latestDispatch.Time
  const eventKey = latestDispatch.ID ? `${latestDispatch.ID}|${eventIso || ''}` : eventIso || raw
  const stale = isBeforeServerStart(eventIso, snapshot.ServerStartedAt)
  const stamp = formatAlertTimestamp(eventIso, stale)
  const currentTimeSuffix = !stale && stamp ? ` (${stamp})` : ''

  if (kind === 'budget' || /budget.?limit|budget.?exceeded/i.test(raw)) {
    return {
      kind: 'budget',
      title:
        limit > 0
          ? vi
            ? `Đã chạm giới hạn ${limit.toFixed(2)} USD`
            : `Reached budget limit of $${limit.toFixed(2)}`
          : vi
            ? 'Đã chạm giới hạn ngân sách'
            : 'Budget limit reached',
      detail: raw || undefined,
      eventKey,
      occurredAt: eventIso,
      actionLabel: vi ? 'Mở cài đặt ngân sách' : 'Open budget settings',
      actionTarget: 'settings-budget',
    }
  }

  if (kind === 'quota' || /\b402\b|insufficient.?balance|quota|out of credits/i.test(raw)) {
    const displayProvider = resolveDisplayProvider(raw, snapshot.Provider || '', configuredProviders)
    const who = displayProvider || (vi ? 'nhà cung cấp AI' : 'the AI provider')
    return {
      kind: 'quota',
      title: stale
        ? vi
          ? `Lần chạy gần nhất${stamp ? ` (${stamp})` : ''} dừng vì ${who} báo hết tiền.`
          : `Last run${stamp ? ` (${stamp})` : ''} stopped because ${who} reported insufficient balance.`
        : displayProvider
          ? vi
            ? `Tài khoản ${displayProvider} đã hết tiền${currentTimeSuffix}`
            : `${displayProvider} account is out of balance${currentTimeSuffix}`
          : vi
            ? `Tài khoản AI đã hết tiền${currentTimeSuffix}`
            : `AI account is out of balance${currentTimeSuffix}`,
      detail: raw || undefined,
      stale,
      eventKey,
      occurredAt: eventIso,
      actionLabel: vi ? 'Mở cài đặt API' : 'Open API settings',
      actionTarget: 'settings-models',
    }
  }

  if (kind === 'auth' || /\b401\b|invalid.?api.?key|unauthorized|authentication/i.test(raw)) {
    return {
      kind: 'auth',
      title: stale
        ? vi
          ? `Lần chạy gần nhất${stamp ? ` (${stamp})` : ''} dừng vì API key không đúng.`
          : `Last run${stamp ? ` (${stamp})` : ''} stopped because the API key was invalid.`
        : vi
          ? `API key không đúng${currentTimeSuffix}`
          : `Invalid API key${currentTimeSuffix}`,
      detail: raw || undefined,
      stale,
      eventKey,
      occurredAt: eventIso,
      actionLabel: vi ? 'Mở cài đặt API' : 'Open API settings',
      actionTarget: 'settings-models',
    }
  }

  if (kind === 'rate_limit' || /\b429\b|rate.?limit|too many requests/i.test(raw)) {
    return {
      kind: 'rate_limit',
      title: stale
        ? vi
          ? `Lần chạy gần nhất${stamp ? ` (${stamp})` : ''} dừng vì nhà cung cấp giới hạn tốc độ.`
          : `Last run${stamp ? ` (${stamp})` : ''} stopped because the provider rate-limited requests.`
        : vi
          ? `Nhà cung cấp đang giới hạn tốc độ${currentTimeSuffix}`
          : `Provider is rate-limiting requests${currentTimeSuffix}`,
      detail: raw || undefined,
      stale,
      eventKey,
      occurredAt: eventIso,
      actionLabel: vi ? 'Thử chạy lại' : 'Retry',
      actionTarget: 'resume',
    }
  }

  return {
    kind: 'error',
    title: stale
      ? vi
        ? `Lần chạy gần nhất${stamp ? ` (${stamp})` : ''} dừng do gặp lỗi.`
        : `Last run${stamp ? ` (${stamp})` : ''} stopped due to an error.`
      : vi
        ? `AI đã dừng do gặp lỗi${currentTimeSuffix}`
        : `AI stopped due to an error${currentTimeSuffix}`,
    detail: raw || undefined,
    stale,
    eventKey,
    occurredAt: eventIso,
    actionLabel: vi ? 'Thử chạy lại' : 'Retry',
    actionTarget: 'resume',
  }
}

// Reuses the same classification rules for manual connection checks ("Kiểm tra lại").
export function classifyProviderError(
  raw: string,
  snapshotProvider: string,
  lang: 'vi' | 'en' = 'vi',
  configuredProviders?: string[],
): { kind: Exclude<RuntimeStopAlertKind, 'budget'>; title: string; detail?: string } {
  const vi = lang === 'vi'
  const text = raw.trim()
  if (/\b402\b|insufficient.?balance|quota|out of credits/i.test(text)) {
    const displayProvider = resolveDisplayProvider(text, snapshotProvider, configuredProviders)
    return {
      kind: 'quota',
      title: displayProvider
        ? vi
          ? `Tài khoản ${displayProvider} đã hết tiền`
          : `${displayProvider} account is out of balance`
        : vi
          ? 'Tài khoản AI đã hết tiền'
          : 'AI account is out of balance',
      detail: text || undefined,
    }
  }
  if (/\b401\b|invalid.?api.?key|unauthorized|authentication/i.test(text)) {
    return {
      kind: 'auth',
      title: vi ? 'API key không đúng' : 'Invalid API key',
      detail: text || undefined,
    }
  }
  if (/\b429\b|rate.?limit|too many requests/i.test(text)) {
    return {
      kind: 'rate_limit',
      title: vi ? 'Nhà cung cấp đang giới hạn tốc độ' : 'Provider is rate-limiting requests',
      detail: text || undefined,
    }
  }
  return {
    kind: 'error',
    title: vi ? 'Không kết nối được với mô hình AI' : 'Could not connect to the AI model',
    detail: text || undefined,
  }
}
