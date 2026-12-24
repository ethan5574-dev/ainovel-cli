// External store for the single /api/events SSE connection, consumed via useSyncExternalStore
// selector hooks (see sseHooks.ts) so a `delta` tick doesn't re-render panels that only care
// about `snapshot`. No Redux/Zustand — the data shape (one replace-on-push snapshot, one
// append/patch event log, one transient text buffer, import progress) fits a plain
// external store cleanly.
//
// Reconnection has two layers, matching internal/web/server.go's handleEvents:
//  - Fresh tab / full page reload: events starts empty, so we connect to /api/events with no
//    `?after=` and let the server backfill the recent durable queue (including recent ERROR
//    events so failures survive reloads).
//  - In-tab reconnect after events are already loaded: EventSource's native `Last-Event-ID`
//    handles automatic retries, and we also pass the in-memory `lastEventId` as `?after=`
//    when calling connect() again.
// Either path can occasionally re-deliver an event the client already rendered — upsertEvent's
// dedupe key handles that for events with a stable ID (call-correlated DISPATCH/TOOL/DECISION
// rows); for ID-less rows (SYSTEM/ERROR/...) it falls back to a content key, since those are
// byte-identical on replay.
import { confirmPageBook } from '../api/client'
import type { HostEvent, ImportEvent, UISnapshot } from '../api/types'

export type ConnectionStatus = 'connecting' | 'open' | 'reconnecting' | 'closed'

const MAX_EVENTS = 500
const MAX_STREAM_CHARS = 120_000
const STREAM_TRIM_TO = 100_000

type Listener = () => void

function makeSlice<T>(initial: T) {
  let value = initial
  const listeners = new Set<Listener>()
  return {
    get: () => value,
    set(next: T) {
      value = next
      for (const l of listeners) l()
    },
    subscribe(l: Listener) {
      listeners.add(l)
      return () => listeners.delete(l)
    },
  }
}

function eventKey(ev: HostEvent): string {
  return ev.ID || `${ev.Category}|${ev.Time}|${ev.Summary}`
}

export function createSSEStore() {
  const status = makeSlice<ConnectionStatus>('connecting')
  const snapshot = makeSlice<UISnapshot | null>(null)
  const events = makeSlice<HostEvent[]>([])
  const streamBuffer = makeSlice<string>('')
  const importEvent = makeSlice<ImportEvent | null>(null)

  let source: EventSource | null = null
  let lastEventId = ''
  let pendingStream = ''
  let streamFrame: number | null = null
  const seenKeys = new Set<string>()

  function upsertEvent(list: HostEvent[], ev: HostEvent): HostEvent[] {
    const key = eventKey(ev)
    if (ev.ID) {
      const idx = list.findIndex((e) => e.ID === ev.ID)
      if (idx !== -1) {
        const next = list.slice()
        next[idx] = ev
        return next
      }
    } else if (seenKeys.has(key)) {
      return list // duplicate replay of a non-call event we've already rendered
    }
    seenKeys.add(key)
    const next = list.length >= MAX_EVENTS ? list.slice(list.length - MAX_EVENTS + 1) : list.slice()
    next.push(ev)
    return next
  }

  function connect() {
    if (source) return
    status.set('connecting')
    const url = events.get().length > 0 && lastEventId !== ''
      ? `/api/events?after=${encodeURIComponent(lastEventId)}`
      : '/api/events'
    source = new EventSource(url)

    source.onopen = () => status.set('open')
    source.onerror = () => {
      // readyState CLOSED means EventSource gave up for good (e.g. the server responded
      // 503 because setup isn't complete) — it will not retry on its own. CONNECTING means
      // it's mid-retry already.
      status.set(source?.readyState === EventSource.CLOSED ? 'closed' : 'reconnecting')
    }

    // Sent first on every connection. A different book means it was switched in another tab:
    // stop listening so its data never mixes in, then reload (unsaved edits still get asked about).
    source.addEventListener('book', (e) => {
      if (confirmPageBook(JSON.parse((e as MessageEvent).data) as string)) return
      source?.close()
      status.set('closed')
      window.location.assign('/')
    })
    source.addEventListener('snapshot', (e) => {
      snapshot.set(JSON.parse((e as MessageEvent).data))
    })
    source.addEventListener('event', (e) => {
      const msg = e as MessageEvent
      if (msg.lastEventId) lastEventId = msg.lastEventId
      events.set(upsertEvent(events.get(), JSON.parse(msg.data)))
    })
    source.addEventListener('delta', (e) => {
      const chunk = JSON.parse((e as MessageEvent).data) as string
      pendingStream += chunk
      if (streamFrame === null) streamFrame = requestAnimationFrame(() => {
        let next = streamBuffer.get() + pendingStream
        pendingStream = ''
        streamFrame = null
        if (next.length > MAX_STREAM_CHARS) {
          let start = next.length - STREAM_TRIM_TO
          if (next.charCodeAt(start) >= 0xdc00 && next.charCodeAt(start) <= 0xdfff) start++
          next = next.slice(start)
        }
        streamBuffer.set(next)
      })
    })
    source.addEventListener('clear', () => {
      if (streamFrame !== null) cancelAnimationFrame(streamFrame)
      streamFrame = null
      pendingStream = ''
      streamBuffer.set('')
    })
    source.addEventListener('import', (e) => {
      importEvent.set(JSON.parse((e as MessageEvent).data))
    })
  }

  function disconnect() {
    if (streamFrame !== null) cancelAnimationFrame(streamFrame)
    streamFrame = null
    pendingStream = ''
    source?.close()
    source = null
  }

  return {
    status,
    snapshot,
    events,
    streamBuffer,
    importEvent,
    connect,
    disconnect,
  }
}

export type SSEStore = ReturnType<typeof createSSEStore>
