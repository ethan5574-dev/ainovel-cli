// Typed REST client for the endpoints internal/web/server.go exposes today.
// New endpoints land here as later phases add them (see the plan's API surface table).
import type {
  ApplySettingsResult,
  BookSnapshot,
  ChapterDetail,
  ChapterVersion,
  CoCreateMessage,
  CoCreateReply,
  DiagnosticReport,
  LibrarySnapshot,
  ModelConfiguration,
  ModelDraft,
  ProviderPreset,
  SetupCompleteRequest,
  SetupProtocolType,
  SpeechStatus,
  StoryBibleSnapshot,
  UISnapshot,
  UpdateChapterResult,
  WritingSettings,
} from './types'

export class ApiError extends Error {
  code?: string
  status?: number
  section?: string
  field?: string
  constructor(message: string, code?: string, status?: number, section?: string, field?: string) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.section = section
    this.field = field
  }
}

const BOOK_HEADER = 'X-Book-Id'
let pageBookId = ''

// Records which book this page shows. Returns false when the server has another one open.
export function confirmPageBook(id: string): boolean {
  if (!pageBookId) pageBookId = id
  return pageBookId === id
}

// Every call names the book this page shows, so the server can refuse a stale tab instead of
// writing into whichever book was opened since.
async function bookFetch(path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers)
  if (pageBookId) headers.set(BOOK_HEADER, pageBookId)
  const res = await fetch(path, { ...init, headers })
  const id = res.headers.get(BOOK_HEADER)
  if (id) confirmPageBook(id)
  return res
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await bookFetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  })
  const data = await res.json().catch(() => ({ error: res.statusText }))
  if (!res.ok) {
    throw new ApiError(data?.error || res.statusText, data?.code, res.status, data?.section, data?.field)
  }
  return data as T
}

function post<T>(path: string, body?: unknown): Promise<T> {
  return request<T>(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined })
}

export function getSnapshot(): Promise<UISnapshot> {
  return request('/api/snapshot')
}

export function getLibrary(): Promise<LibrarySnapshot> {
  return request('/api/library')
}

// pause: the user agreed to pause the AI in the book being left.
export function openBook(id: string, pause = false): Promise<{ ok: boolean }> {
  return post('/api/library/open', { id, pause })
}

export function newBook(pause = false): Promise<{ ok: boolean }> {
  return post('/api/library/new', { pause })
}

export function trashBook(id: string): Promise<{ ok: boolean }> {
  return post('/api/library/trash', { id })
}

export function restoreBook(id: string): Promise<{ ok: boolean }> {
  return post('/api/library/restore', { id })
}

export function getHealth(): Promise<{ ok: boolean; dir: string }> {
  return request('/api/health')
}

export function start(prompt: string): Promise<{ ok: boolean }> {
  return post('/api/start', { prompt })
}

export function resume(): Promise<{ ok: boolean; label?: string }> {
  return post('/api/resume')
}

export function continueIdle(text: string): Promise<{ ok: boolean }> {
  return post('/api/continue', { text })
}

export function steer(text: string, options?: { stopAfterRevision?: boolean }): Promise<{ ok: boolean }> {
  return post('/api/steer', {
    text,
    stopAfterRevision: Boolean(options?.stopAfterRevision),
  })
}

export function abort(): Promise<{ ok: boolean }> {
  return post('/api/abort')
}

export function advanceNext(): Promise<{ ok: boolean }> {
  return post('/api/next')
}

export function reopen(direction: string): Promise<{ ok: boolean }> {
  return post('/api/reopen', { direction })
}

export type AdvanceMode = 'auto' | 'review'

export function setReviewMode(mode: AdvanceMode): Promise<{ ok: boolean }> {
  return post('/api/review', { mode })
}

export function getSetupStatus(): Promise<{ needsSetup: boolean }> {
  return request('/api/setup/status')
}

export function getSetupProviders(): Promise<{ providers: ProviderPreset[]; types: SetupProtocolType[] }> {
  return request('/api/setup/providers')
}

export function completeSetup(req: SetupCompleteRequest): Promise<{ ok: boolean }> {
  return post('/api/setup/complete', req)
}

export function getBook(): Promise<BookSnapshot> {
  return request<BookSnapshot>('/api/book').then((book) => ({
    ...book,
    chapters: Array.isArray(book.chapters) ? book.chapters : [],
    volumes: Array.isArray(book.volumes) ? book.volumes : undefined,
    unsyncedChapters: Array.isArray(book.unsyncedChapters) ? book.unsyncedChapters : [],
    revisionError: book.revisionError || undefined,
  }))
}

export function getBible(): Promise<StoryBibleSnapshot> {
  return request<StoryBibleSnapshot>('/api/bible').then((bible) => ({
    ...bible,
    characters: Array.isArray(bible.characters) ? bible.characters : [],
    snapshots: Array.isArray(bible.snapshots) ? bible.snapshots : [],
    worldRules: Array.isArray(bible.worldRules) ? bible.worldRules : [],
    foreshadow: Array.isArray(bible.foreshadow) ? bible.foreshadow : [],
    timeline: Array.isArray(bible.timeline) ? bible.timeline : [],
    relationships: Array.isArray(bible.relationships) ? bible.relationships : [],
    stateChanges: Array.isArray(bible.stateChanges) ? bible.stateChanges : [],
    reviews: Array.isArray(bible.reviews) ? bible.reviews : [],
  }))
}

export function getChapter(chapter: number): Promise<ChapterDetail> {
  return request(`/api/chapters/${chapter}`)
}

export function getChapterVersions(chapter: number): Promise<ChapterVersion[]> {
  return request(`/api/chapters/${chapter}/versions`)
}

export function getChapterVersion(chapter: number, id: string): Promise<{ content: string }> {
  return request(`/api/chapters/${chapter}/versions/${id}`)
}

export function updateChapter(
  chapter: number,
  content: string,
  options?: { title?: string; commit?: boolean; sync?: boolean }
): Promise<UpdateChapterResult> {
  return request(`/api/chapters/${chapter}`, {
    method: 'PUT',
    body: JSON.stringify({
      title: options?.title,
      content,
      commit: options?.commit ?? false,
      sync: options?.sync ?? false,
    }),
  })
}

export function getModelConfiguration(): Promise<ModelConfiguration> {
  return request('/api/config')
}

export function getWritingSettings(): Promise<WritingSettings> { return request('/api/settings') }
export function saveWritingSettings(settings: WritingSettings): Promise<WritingSettings> { return post('/api/settings', settings) }
export function applySettings(payload: Record<string, unknown>): Promise<ApplySettingsResult> { return post('/api/settings/apply', payload) }
export function simulate(): Promise<{ ok: boolean }> { return post('/api/simulation') }
export function diagnostics(): Promise<DiagnosticReport> { return request('/api/diagnostics') }
export function syncRevisions(): Promise<unknown> { return post('/api/revisions/sync') }
export function getSpeechStatus(): Promise<SpeechStatus> { return request('/api/speech') }
export function installSpeech(): Promise<SpeechStatus> { return post('/api/speech/install') }
export function speak(text: string, signal: AbortSignal): Promise<{ url: string }> {
  return request('/api/speech', { method: 'POST', body: JSON.stringify({ text }), signal })
}
export function buildRelationshipMap(): Promise<{ ok: boolean }> { return post('/api/relationships/map') }

export function configureProvider(draft: ModelDraft): Promise<ModelConfiguration> {
  return post('/api/config/provider', draft)
}

export function testProvider(draft: ModelDraft): Promise<{ ok: boolean }> {
  return post('/api/config/test', draft)
}

export interface ModelCheckResult {
  ok: boolean
  configuredProvider: string
  configuredModel: string
  actualModel?: string
  redirected: boolean
  pricingEstimated: boolean
}

export function checkCurrentModel(): Promise<ModelCheckResult> {
  return post('/api/config/check')
}

export function switchModel(provider: string, model: string, role = 'default'): Promise<ModelConfiguration> {
  return post('/api/config/model', { provider, model, role })
}

export async function importNovel(
  file: File,
  options: { guidance: string; storyResolution: string; continueAfter: boolean },
): Promise<{ ok: boolean }> {
  const form = new FormData()
  form.set('file', file)
  form.set('autoConfirm', 'true')
  form.set('guidance', options.guidance)
  form.set('storyResolution', options.storyResolution)
  form.set('continueAfter', String(options.continueAfter))
  const res = await bookFetch('/api/import', { method: 'POST', body: form })
  const data = await res.json().catch(() => ({ error: res.statusText }))
  if (!res.ok) throw new ApiError(data?.error || res.statusText, data?.code, res.status)
  return data
}

export function resumeImport(options: {
  acceptSegmentation?: boolean
  storyResolution?: string
  continueAfter?: boolean
}): Promise<{ ok: boolean }> {
  return post('/api/import/resume', options)
}

export async function exportNovel(format: 'txt' | 'epub', from = 0, to = 0): Promise<void> {
  const res = await bookFetch('/api/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ format, from, to }),
  })
  if (!res.ok) {
    const data = await res.json().catch(() => ({ error: res.statusText }))
    throw new ApiError(data?.error || res.statusText, data?.code, res.status)
  }
  const blob = await res.blob()
  const disposition = res.headers.get('Content-Disposition') || ''
  const filename = disposition.match(/filename="([^"]+)"/)?.[1] || `novel.${format}`
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

export function coCreateRound(history: CoCreateMessage[], stage: boolean): Promise<CoCreateReply> {
  return post('/api/cocreate/round', { history, stage })
}

export function pauseForCoCreate(): Promise<{ ok: boolean }> {
  return post('/api/cocreate/pause')
}

export function resumeFromCoCreate(draft: string): Promise<{ ok: boolean }> {
  return post('/api/cocreate/resume', { draft })
}

export function cancelCoCreate(): Promise<{ ok: boolean }> {
  return post('/api/cocreate/cancel')
}
