// Pure, dependency-free helper implementing §3.5 editorial issue rules.
// Only PendingRewrites and recheck.result.unresolved_issues count as "Needs edit".
// Kept free of React/DOM imports and TS enums so Node 24 can import and test it directly.

export interface ReviewIssueLike {
  chapters?: number[]
  requires_change?: boolean
}

export interface ReviewRecheckLike {
  chapters?: number[]
  result?: {
    unresolved_issues?: { issue: number; evidence?: string }[]
  }
}

export interface ReviewEntryLike {
  chapter: number
  issues?: ReviewIssueLike[]
  recheck?: ReviewRecheckLike
}

function resolveZeroBasedIssueIndex(issueRef: number, issueCount: number): number {
  if (issueCount <= 0) return -1
  // Backend recheck issue references are 1-based normally; accept 0 only when explicitly 0.
  if (issueRef === 0) return 0
  const oneBased = issueRef - 1
  if (oneBased >= 0 && oneBased < issueCount) return oneBased
  if (issueRef >= 0 && issueRef < issueCount) return issueRef
  return -1
}

export function getUnresolvedIssueIndices(review?: ReviewEntryLike | null): Set<number> {
  const result = new Set<number>()
  const unresolved = review?.recheck?.result?.unresolved_issues
  if (!unresolved || unresolved.length === 0) return result
  const count = review?.issues?.length ?? 0
  for (const item of unresolved) {
    const idx = resolveZeroBasedIssueIndex(item.issue, count)
    if (idx >= 0) result.add(idx)
  }
  return result
}

export function computeIssueChapters(
  pendingRewrites?: number[] | null,
  reviews?: ReviewEntryLike[] | null,
): Set<number> {
  const out = new Set<number>()

  if (pendingRewrites) {
    for (const ch of pendingRewrites) {
      if (ch > 0) out.add(ch)
    }
  }

  if (reviews) {
    for (const review of reviews) {
      const unresolved = review.recheck?.result?.unresolved_issues
      if (!unresolved || unresolved.length === 0) continue

      const issues = review.issues ?? []
      for (const item of unresolved) {
        const idx = resolveZeroBasedIssueIndex(item.issue, issues.length)
        const targetIssue = idx >= 0 ? issues[idx] : undefined
        if (targetIssue?.chapters && targetIssue.chapters.length > 0) {
          for (const ch of targetIssue.chapters) {
            if (ch > 0) out.add(ch)
          }
        } else if (review.recheck?.chapters && review.recheck.chapters.length > 0) {
          for (const ch of review.recheck.chapters) {
            if (ch > 0) out.add(ch)
          }
        } else if (review.chapter > 0) {
          out.add(review.chapter)
        }
      }
    }
  }

  return out
}
