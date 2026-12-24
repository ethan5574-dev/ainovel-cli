import { DEFAULT_DRAWER_WIDTH, MAX_DRAWER_WIDTH, MIN_DRAWER_WIDTH } from './drawerWidth'

const STOP_AFTER_REVISION_KEY = 'ainovel:stop_after_revision'
const DRAWER_WIDTH_KEY = 'ainovel:drawer_width'
const DISMISSED_ALERT_KEY = 'ainovel:dismissed_alert_key'

export function getStopAfterRevision(): boolean {
  try {
    return localStorage.getItem(STOP_AFTER_REVISION_KEY) !== 'false'
  } catch {
    return true
  }
}

export function setStopAfterRevision(value: boolean): void {
  try {
    localStorage.setItem(STOP_AFTER_REVISION_KEY, value ? 'true' : 'false')
  } catch {
    // Ignore storage errors (e.g. private browsing restrictions).
  }
}

export function getDrawerWidth(): number {
  try {
    const raw = localStorage.getItem(DRAWER_WIDTH_KEY)
    if (!raw) return DEFAULT_DRAWER_WIDTH
    const parsed = Number(raw)
    if (!Number.isFinite(parsed)) return DEFAULT_DRAWER_WIDTH
    return Math.round(Math.min(MAX_DRAWER_WIDTH, Math.max(MIN_DRAWER_WIDTH, parsed)))
  } catch {
    return DEFAULT_DRAWER_WIDTH
  }
}

export function setDrawerWidth(value: number): void {
  try {
    if (!Number.isFinite(value)) return
    const bounded = Math.round(Math.min(MAX_DRAWER_WIDTH, Math.max(MIN_DRAWER_WIDTH, value)))
    localStorage.setItem(DRAWER_WIDTH_KEY, String(bounded))
  } catch {
    // Ignore storage errors (e.g. private browsing restrictions).
  }
}

export function getDismissedAlertKey(): string | null {
  try {
    return localStorage.getItem(DISMISSED_ALERT_KEY) || null
  } catch {
    return null
  }
}

export function setDismissedAlertKey(key: string | null): void {
  try {
    if (!key) {
      localStorage.removeItem(DISMISSED_ALERT_KEY)
      return
    }
    localStorage.setItem(DISMISSED_ALERT_KEY, key)
  } catch {
    // Ignore storage errors (e.g. private browsing restrictions).
  }
}
