// Wire types for the Go backend (internal/web, internal/host).
//
// Two JSON casing conventions coexist on purpose — don't "fix" one to match the other:
//  - Structs owned by internal/host (Event, UISnapshot, OutlineSnapshot, AgentSnapshot,
//    AgentCacheStat, AgentContextSnapshot, CoCreateReply) have NO `json` tags in Go, so they
//    marshal using the exact Go field name (PascalCase). Mirrored verbatim here.
//  - Request/response DTOs defined in internal/web/server.go (textRequest, reviewRequest,
//    setupCompleteRequest) and domain structs DO have explicit
//    `json` tags (lowerCamelCase). Mirrored per-tag here.
// Verify with a live `curl` against a running `ainovel-cli web` before trusting a shape you
// haven't seen on the wire yet — this file is derived from reading Go source, not from
// observed responses.

export interface OutlineSnapshot {
  Chapter: number
  Title: string
  CoreEvent: string
}

export interface AgentContextSnapshot {
  Tokens: number
  ContextWindow: number
  Percent: number
  Scope: string
  Strategy: string
  ActiveMessages: number
  SummaryMessages: number
  CompactedCount: number
  KeptCount: number
}

export interface AgentSnapshot {
  Name: string
  State: string
  TaskID: string
  TaskKind: string
  Summary: string
  Tool: string
  Turn: number
  Context: AgentContextSnapshot
  UpdatedAt: string // time.Time -> RFC3339
}

export interface AgentCacheStat {
  Role: string
  Model: string
  Input: number
  Output: number
  CacheRead: number
  CacheWrite: number
  Cost: number
  Saved: number
  CacheCapable: boolean
  RecentCacheRead: number
  RecentInput: number
  RecentSamples: number
}

// Mirrors internal/host/events.go UISnapshot exactly (field-for-field, same order).
export interface UISnapshot {
  Provider: string
  BookTitle: string
  ModelName: string
  ModelContextWindow: number
  ThinkingLevel: string
  Style: string
  Language?: string
  RuntimeState: string // idle / running / pausing / paused / completed
  StatusLabel: string
  Phase: string
  Flow: string
  CurrentChapter: number
  TotalChapters: number
  CompletedCount: number
  TotalWordCount: number
  InProgressChapter: number
  PendingRewrites: number[]
  RewriteReason: string
  PendingSteer: string
  AdvanceMode: string
  AdvancePermitChapter: number
  HasAdvanceHold: boolean
  AdvanceHoldReason: string
  RecoveryLabel: string
  IsRunning: boolean
  ServerStartedAt?: string
  Agents: AgentSnapshot[]

  TotalInputTokens: number
  TotalOutputTokens: number
  TotalCacheReadTokens: number
  TotalCacheWriteTokens: number
  TotalCostUSD: number
  TotalSavedUSD: number
  CostEstimated?: boolean
  BudgetLimitUSD: number

  OverallCacheCapable: boolean
  OverallRecentCacheRead: number
  OverallRecentInput: number
  OverallRecentSamples: number
  TotalCacheBreaks: number
  MissingAssistantUsage: number

  CachePerAgent: AgentCacheStat[]
  CachePerModel: AgentCacheStat[]

  Synopsis: string
  Premise: string
  Outline: OutlineSnapshot[]
  Characters: string[]
  SupportingCount: number
  RecentSupporting: string[]
  Layered: boolean
  CurrentVolumeArc: string
  NextVolumeTitle: string
  CompassDirection: string
  CompassScale: string

  LastCommitSummary: string
  LastReviewSummary: string
  LastCheckpointName: string
  RecentSummaries: string[]
}

// Mirrors internal/host/events.go Event. Category: DISPATCH/TOOL/DECISION/SYSTEM/REVIEW/
// CHECK/ERROR/CONTEXT/USER/COMPACT. Level: info/warn/error/success.
// Running() semantics: ID !== "" && FinishedAt is zero -> in-place update to an existing
// row, not a new row (Go zero time.Time marshals as "0001-01-01T00:00:00Z").
export interface HostEvent {
  ID: string
  Time: string
  FinishedAt: string
  Failed: boolean
  Category: string
  Agent: string
  Summary: string
  Detail: string
  Kind: string
  Level: string
  Depth: number
  Duration: number // time.Duration -> nanoseconds
  RetryAt: string
}

export const ZERO_TIME = '0001-01-01T00:00:00Z'

// internal/bootstrap/setup.go ProviderPreset — no json tags, PascalCase.
export interface ProviderPreset {
  Name: string
  Label: string
  BaseURL: string
  NeedType: boolean
  APIKeyOptional: boolean
}

// internal/web/server.go setupProtocolType — has json tags.
export interface SetupProtocolType {
  name: string
  label: string
}

// internal/web/server.go setupCompleteRequest — has json tags.
export interface SetupCompleteRequest {
  provider: string
  type?: string
  apiKey?: string
  baseURL?: string
  model: string
}

export function isEventRunning(e: HostEvent): boolean {
  return e.ID !== '' && (e.FinishedAt === '' || e.FinishedAt === ZERO_TIME)
}

export interface CoCreateReply {
  Message: string
  Prompt: string
  Ready: boolean
  Suggestions: string[]
  Raw: string
}

export interface ModelConfig {
  name: string
  context_window?: number
  json_schema?: boolean
}

export interface ProviderSnapshot {
  Name: string
  Type: string
  API: string
  BaseURL: string
  Models: ModelConfig[]
  HasAPIKey: boolean
  APIKeyHint: string
  RequiresAPIKey: boolean
}

export interface ModelConfiguration {
  Providers: ProviderSnapshot[]
  DefaultProvider: string
  DefaultModel: string
  ConfigPath: string
  References: Record<string, string[]>
}

export interface ModelDraft {
  provider: string
  type?: string
  api?: string
  baseURL?: string
  models: ModelConfig[]
  renames?: { from: string; to: string }[]
  apiKeyAction: 'keep' | 'replace' | 'clear'
  apiKey?: string
  testModel?: string
}

export interface WritingSettings {
  language: string
  bookLanguage?: string
  globalLanguage?: string
  style: string
  styleIsGlobal?: boolean
  styles?: string[]
  contextWindow: number
  reasoningEffort: string
  roles: Record<string, { provider: string; model: string; reasoning_effort?: string; fallbacks?: { provider: string; model: string }[] }>
  budget: { book_usd?: number; warn_ratio?: number; hard_stop?: boolean }
  notify: { enabled?: boolean; command?: string; events?: string[] }
  disableUpdateCheck: boolean
}

export interface ApplySettingsResult {
  settings: WritingSettings
  config: ModelConfiguration
  advanceMode: string
  bookLanguage: string
  globalLanguage: string
}

export interface ChapterListItem {
  chapter: number
  title: string
  coreEvent?: string
  summary?: string
  status: 'planned' | 'writing' | 'completed'
  wordCount: number
  volume?: number
  arc?: number
}

export interface ArcItem {
  index: number
  title: string
  goal?: string
  summary?: string
  startChapter: number
  endChapter: number
  expanded: boolean
  estimatedChapters?: number
}

export interface VolumeItem {
  index: number
  title: string
  theme?: string
  final?: boolean
  summary?: string
  arcs: ArcItem[]
}

export interface BookSnapshot {
  name: string
  premise: string
  phase: string
  chapters: ChapterListItem[]
  volumes?: VolumeItem[]
  unsyncedChapters: number[]
  revisionError?: string
}

export interface UpdateChapterResult {
  ok: boolean
  chapter: number
  status: string
  wordCount: number
  synced: boolean
  syncError?: string
}

export interface Character {
  name: string
  aliases?: string[]
  role: string
  description: string
  arc: string
  traits: string[]
  tier?: string
}

export interface CharacterSnapshot {
  volume: number
  arc: number
  name: string
  status: string
  power?: string
  motivation: string
  relations?: string
}

export interface WorldRule {
  category: string
  rule: string
  boundary: string
}

export interface StoryCompass {
  ending_direction: string
  open_threads?: string[]
  estimated_scale?: string
  last_updated?: number
}

export interface ForeshadowEntry {
  id: string
  description: string
  planted_at: number
  status: 'planted' | 'advanced' | 'resolved' | string
  resolved_at?: number
}

export interface TimelineEvent {
  chapter: number
  time: string
  event: string
  characters?: string[]
}

export interface RelationshipEntry {
  character_a: string
  character_b: string
  label?: string
  relation: string
  chapter: number
}

export interface StateChange {
  chapter: number
  entity: string
  field: string
  old_value?: string
  new_value: string
  reason?: string
}

export interface ConsistencyIssue {
  type: string
  severity: 'critical' | 'error' | 'warning' | string
  description: string
  evidence?: string
  suggestion?: string
  chapters?: number[]
  requires_change: boolean
}

export interface DimensionScore {
  dimension: string
  score: number
  verdict?: string
  comment?: string
}

export interface ReviewRecheck {
  chapters: number[]
  result?: {
    summary: string
    unresolved_issues?: { issue: number; evidence: string }[]
  }
}

export interface ReviewEntry {
  chapter: number
  scope: 'chapter' | 'global' | 'arc' | string
  issues: ConsistencyIssue[]
  dimensions?: DimensionScore[]
  contract_status?: string
  contract_misses?: string[]
  contract_notes?: string
  verdict: 'accept' | 'polish' | 'rewrite' | string
  summary: string
  affected_chapters?: number[]
  recheck?: ReviewRecheck
}

export interface WritingStyleRules {
  volume: number
  arc: number
  prose: string[]
  dialogue: { name: string; rules: string[] }[]
  taboos: string[]
  updated_at: string
}

export interface StoryBibleSnapshot {
  premise: string
  compass?: StoryCompass | null
  characters: Character[]
  snapshots: CharacterSnapshot[]
  worldRules: WorldRule[]
  foreshadow: ForeshadowEntry[]
  timeline: TimelineEvent[]
  relationships: RelationshipEntry[]
  stateChanges: StateChange[]
  reviews: ReviewEntry[]
  styleRules?: WritingStyleRules | null
}

export interface DiagnosticStats {
  CompletedChapters: number
  TotalChapters: number
  TotalWords: number
  AvgWordsPerCh: number
  Phase: string
  Flow: string
  PlanningTier: string
  ReviewCount: number
  RewriteCount: number
  AvgReviewScore: number
  ForeshadowOpen: number
  ForeshadowStale: number
}

export interface DiagnosticFinding {
  Rule: string
  Category: string
  Severity: string
  Confidence: string
  AutoLevel: string
  Target: string
  Title: string
  Evidence: string
  Suggestion: string
}

export interface DiagnosticReport {
  Stats: DiagnosticStats
  Findings: DiagnosticFinding[]
  Actions?: { SourceRule: string; Kind: string; Severity: string; Summary: string; Message: string }[]
}

export interface ChapterDetail {
  chapter: number
  status: string
  content: string
  outline: { chapter: number; title: string; core_event: string; hook: string; scenes: string[] } | null
  summary: { chapter: number; title: string; summary: string; characters: string[]; key_events: string[] } | null
  plan: Record<string, unknown> | null
  versions: number // earlier texts kept in history/
}

export interface ChapterVersion {
  id: string
  savedAt: string
  wordCount: number
}

export interface CoCreateMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface ImportEvent {
  stage: string
  current: number
  total: number
  message: string
  level: string
  key: string
  retryAt: string
  error: string
  continued: boolean
}

// SSE envelope: server sends `event: <name>\ndata: <json>\n\n`; the event name is not part
// of the JSON body (see writeSSE in server.go), so each SSE `data:` payload below is typed
// per event name, not wrapped in a shared envelope.
export type SSEMessage =
  | { event: 'snapshot'; data: UISnapshot }
  | { event: 'event'; data: HostEvent }
  | { event: 'delta'; data: string }
  | { event: 'clear'; data: boolean }
  | { event: 'import'; data: ImportEvent }

export interface LibraryBook {
  id: string
  title: string
  synopsis: string
  phase: string
  completed: number
  total: number
  words: number
  pendingRewrites: number
  updatedAt: string
  current: boolean
  running: boolean
}

export interface LibrarySnapshot {
  books: LibraryBook[]
  trash: LibraryBook[]
}

export interface SpeechStatus {
  installed: boolean
  step?: 'packages' | 'voices'
  error?: string
  noPython?: boolean
}
