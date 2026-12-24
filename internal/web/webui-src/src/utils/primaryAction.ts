// Pure, dependency-free state resolver for the single primary action button
// shared between the Topbar and the main manuscript paper (spec §3.1).
// Kept free of React/DOM imports and TS enums so Node 24 can import and test it directly.

export type PrimaryActionKind =
  | 'reconnecting'
  | 'loading'
  | 'pausing'
  | 'syncing'
  | 'importing'
  | 'pause'
  | 'none'
  | 'export'
  | 'budget-exceeded'
  | 'revision-error'
  | 'sync'
  | 'approve-next'
  | 'resume-rewrite'
  | 'resume-outline'
  | 'resume-write'

export type PrimaryActionEndpoint =
  | '/api/abort'
  | '/api/export'
  | '/api/revisions/sync'
  | '/api/next'
  | '/api/resume'
  | null

export interface PrimaryActionSnapshot {
  Phase?: string
  RuntimeState?: string
  IsRunning?: boolean
  AdvanceMode?: string
  HasAdvanceHold?: boolean
  InProgressChapter?: number
  PendingRewrites?: number[]
  AdvancePermitChapter?: number
  PendingSteer?: string
  CompletedCount?: number
  TotalChapters?: number
  BudgetLimitUSD?: number
  TotalCostUSD?: number
}

export interface PrimaryActionBook {
  chapters?: { chapter: number; status: string }[]
  unsyncedChapters?: number[]
  revisionError?: string
}

export interface PrimaryActionInput {
  snapshot: PrimaryActionSnapshot | null | undefined
  book?: PrimaryActionBook | null
  connectionStatus?: 'connecting' | 'open' | 'reconnecting' | 'closed'
  isSyncing?: boolean
  isImporting?: boolean
  isBudgetExceeded?: boolean
  lang?: 'vi' | 'en'
}

export interface PrimaryAction {
  kind: PrimaryActionKind
  label: string
  disabled: boolean
  endpoint: PrimaryActionEndpoint
  chapter?: number
  count?: number
  variant: 'primary' | 'running' | 'warn' | 'default'
}

export function isAwaitingReview(snapshot: PrimaryActionSnapshot | null | undefined): boolean {
  if (!snapshot) return false
  return (
    snapshot.AdvanceMode === 'review' &&
    !snapshot.IsRunning &&
    snapshot.Phase === 'writing' &&
    !snapshot.HasAdvanceHold &&
    (snapshot.InProgressChapter || 0) === 0 &&
    (!snapshot.PendingRewrites || snapshot.PendingRewrites.length === 0) &&
    (snapshot.AdvancePermitChapter || 0) === 0 &&
    !(snapshot.PendingSteer || '').trim()
  )
}

export function nextChapterNumber(
  snapshot: PrimaryActionSnapshot | null | undefined,
  book?: PrimaryActionBook | null,
): number {
  if ((snapshot?.InProgressChapter || 0) > 0) {
    return snapshot!.InProgressChapter!
  }
  let maxCompleted = 0
  if (book?.chapters) {
    for (const ch of book.chapters) {
      if (ch.status === 'completed' && ch.chapter > maxCompleted) {
        maxCompleted = ch.chapter
      }
    }
  }
  if (maxCompleted === 0) {
    maxCompleted = snapshot?.CompletedCount || 0
  }
  return Math.max(1, maxCompleted + 1)
}

export function resolvePrimaryAction(input: PrimaryActionInput): PrimaryAction {
  const { snapshot, book, connectionStatus, isSyncing, isImporting } = input
  const vi = (input.lang ?? 'vi') === 'vi'

  if (connectionStatus === 'reconnecting' || connectionStatus === 'closed') {
    return {
      kind: 'reconnecting',
      label: vi ? 'Đang kết nối lại…' : 'Reconnecting…',
      disabled: true,
      endpoint: null,
      variant: 'default',
    }
  }

  if (!snapshot) {
    return {
      kind: 'loading',
      label: vi ? 'Đang tải…' : 'Loading…',
      disabled: true,
      endpoint: null,
      variant: 'default',
    }
  }

  if (snapshot.RuntimeState === 'pausing') {
    return {
      kind: 'pausing',
      label: vi ? 'Đang dừng…' : 'Stopping…',
      disabled: true,
      endpoint: null,
      variant: 'default',
    }
  }

  if (isSyncing) {
    return {
      kind: 'syncing',
      label: vi ? 'Đang đồng bộ…' : 'Syncing…',
      disabled: true,
      endpoint: null,
      variant: 'default',
    }
  }

  if (isImporting) {
    return {
      kind: 'importing',
      label: vi ? 'Đang nhập…' : 'Importing…',
      disabled: true,
      endpoint: null,
      variant: 'default',
    }
  }

  if (snapshot.IsRunning) {
    return {
      kind: 'pause',
      label: vi ? 'Tạm dừng' : 'Pause',
      disabled: false,
      endpoint: '/api/abort',
      variant: 'running',
    }
  }

  const phase = (snapshot.Phase || '').trim()
  if (!phase) {
    return {
      kind: 'none',
      label: '',
      disabled: true,
      endpoint: null,
      variant: 'default',
    }
  }

  if (phase === 'complete' || snapshot.RuntimeState === 'completed') {
    return {
      kind: 'export',
      label: vi ? 'Xuất sách' : 'Export book',
      disabled: false,
      endpoint: '/api/export',
      variant: 'primary',
    }
  }

  const budgetLimit = snapshot.BudgetLimitUSD || 0
  const budgetHit =
    Boolean(input.isBudgetExceeded) ||
    (budgetLimit > 0 && (snapshot.TotalCostUSD || 0) >= budgetLimit)
  if (budgetHit) {
    return {
      kind: 'budget-exceeded',
      label: vi ? 'Đã chạm giới hạn ngân sách' : 'Budget limit reached',
      disabled: true,
      endpoint: null,
      variant: 'warn',
    }
  }

  if ((book?.revisionError || '').trim() !== '') {
    return {
      kind: 'revision-error',
      label: vi ? 'Cần kiểm tra bản thảo' : 'Revision check failed',
      disabled: true,
      endpoint: null,
      variant: 'warn',
    }
  }

  const unsyncedCount = book?.unsyncedChapters?.length ?? 0
  if (unsyncedCount > 0) {
    return {
      kind: 'sync',
      label: vi
        ? `Đồng bộ ${unsyncedCount} chương đã sửa`
        : `Sync ${unsyncedCount} edited chapter${unsyncedCount > 1 ? 's' : ''}`,
      disabled: false,
      endpoint: '/api/revisions/sync',
      count: unsyncedCount,
      variant: 'warn',
    }
  }

  if (isAwaitingReview(snapshot)) {
    const ch = nextChapterNumber(snapshot, book)
    return {
      kind: 'approve-next',
      label: vi ? `Duyệt & viết Chương ${ch}` : `Approve & write Chapter ${ch}`,
      disabled: false,
      endpoint: '/api/next',
      chapter: ch,
      variant: 'primary',
    }
  }

  if (snapshot.PendingRewrites && snapshot.PendingRewrites.length > 0) {
    const ch = snapshot.PendingRewrites[0]
    return {
      kind: 'resume-rewrite',
      label: vi ? `Sửa tiếp Chương ${ch}` : `Resume revision Ch. ${ch}`,
      disabled: false,
      endpoint: '/api/resume',
      chapter: ch,
      variant: 'primary',
    }
  }

  if (phase === 'init' || phase === 'premise' || phase === 'outline') {
    return {
      kind: 'resume-outline',
      label: vi ? 'Lập dàn ý tiếp' : 'Continue outlining',
      disabled: false,
      endpoint: '/api/resume',
      variant: 'primary',
    }
  }

  const ch = nextChapterNumber(snapshot, book)
  return {
    kind: 'resume-write',
    label: vi ? `Viết tiếp Chương ${ch}` : `Continue Chapter ${ch}`,
    disabled: false,
    endpoint: '/api/resume',
    chapter: ch,
    variant: 'primary',
  }
}
