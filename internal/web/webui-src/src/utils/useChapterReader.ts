import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import * as api from '../api/client'
import type { SpeechStatus } from '../api/types'
import { splitForSpeech } from './speechText'

export type ReaderPhase = 'off' | 'waiting' | 'playing' | 'paused' | 'missing' | 'installing' | 'error'

interface Piece {
  text: string
  block: number
}

interface Session {
  audio: HTMLAudioElement
  blocks: (Element | null)[] // null: the chapter title, which is outside the article
  pieces: Piece[]
  urls: Map<number, Promise<string>>
  index: number
  paused: boolean
  loaded: boolean
  abort: AbortController
  timer: number
}

const READING_CLASS = 'is-read-aloud'
const PARAGRAPH_PAUSE_MS = 350
const INSTALL_POLL_MS = 2000

function isOnScreen(el: Element | null): boolean {
  if (!el) return true
  const box = el.getBoundingClientRect()
  return box.bottom > 0 && box.top < window.innerHeight
}

// Reads the article aloud, one short piece at a time, preparing the next pieces while one plays.
// Reading stops whenever resetKey changes: another chapter, new text, or the editor opening.
export function useChapterReader(articleRef: RefObject<HTMLElement | null>, title: string, resetKey: string) {
  const [phase, setPhase] = useState<ReaderPhase>('off')
  const [block, setBlock] = useState(0)
  const [blockCount, setBlockCount] = useState(0)
  const [error, setError] = useState<unknown>(null)
  const [install, setInstall] = useState<SpeechStatus | null>(null)
  const session = useRef<Session | null>(null)
  const opening = useRef(0) // changes when a click on Read is no longer wanted

  const stop = useCallback(() => {
    opening.current++
    const s = session.current
    session.current = null
    if (s) {
      s.abort.abort()
      window.clearTimeout(s.timer)
      s.audio.pause()
      s.audio.removeAttribute('src')
      s.blocks.forEach((el) => el?.classList.remove(READING_CLASS))
    }
    setPhase('off')
  }, [])

  const fail = useCallback((err: unknown) => {
    stop()
    setError(err)
    setPhase('error')
  }, [stop])

  const fetchPiece = useCallback((s: Session, index: number): Promise<string> => {
    const known = s.urls.get(index)
    if (known) return known
    const url = api.speak(s.pieces[index].text, s.abort.signal).then((res) => res.url)
    s.urls.set(index, url)
    url.catch(() => { if (s.urls.get(index) === url) s.urls.delete(index) }) // so a later turn asks again
    return url
  }, [])

  const play = useCallback((s: Session) => {
    s.audio.play().catch((err: unknown) => {
      if (session.current !== s) return
      const name = err instanceof DOMException ? err.name : ''
      if (name === 'AbortError') return
      if (name === 'NotAllowedError') {
        // The browser wants another click before it makes sound.
        s.paused = true
        setPhase('paused')
        return
      }
      fail(err)
    })
  }, [fail])

  const goTo = useCallback((s: Session, index: number) => {
    window.clearTimeout(s.timer)
    if (index >= s.pieces.length) {
      stop()
      return
    }
    const previous = s.blocks[s.pieces[s.index].block]
    const next = s.blocks[s.pieces[index].block]
    // Follow the reading only while the listener is following it too.
    if (next && next !== previous && isOnScreen(previous)) {
      const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      next.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' })
    }
    previous?.classList.remove(READING_CLASS)
    next?.classList.add(READING_CLASS)
    s.index = index
    s.loaded = false
    setBlock(s.pieces[index].block)
    s.timer = window.setTimeout(() => { if (!s.paused) setPhase('waiting') }, 400)
    const { signal } = s.abort
    fetchPiece(s, index).then((url) => {
      if (session.current !== s || signal.aborted || s.index !== index) return
      window.clearTimeout(s.timer)
      s.audio.src = url
      s.loaded = true
      if (!s.paused) play(s)
      const ahead = index + 1
      if (ahead < s.pieces.length) {
        fetchPiece(s, ahead)
          .then(() => (ahead + 1 < s.pieces.length ? fetchPiece(s, ahead + 1) : ''))
          .catch(() => {}) // reported when that piece is due
      }
    }, (err: unknown) => {
      if (session.current === s && !signal.aborted) fail(err)
    })
  }, [fail, fetchPiece, play, stop])

  const begin = useCallback(() => {
    const article = articleRef.current
    if (!article) return
    const paragraphs = [...article.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6')].filter((el) => !el.querySelector('p, li'))
    const blocks: (Element | null)[] = []
    const pieces: Piece[] = []
    for (const [el, text] of [[null, title] as const, ...paragraphs.map((p) => [p, p.textContent || ''] as const)]) {
      const parts = splitForSpeech(text)
      if (!parts.length) continue
      parts.forEach((part) => pieces.push({ text: part, block: blocks.length }))
      blocks.push(el)
    }
    if (!pieces.length) return
    const s: Session = {
      audio: new Audio(), blocks, pieces, urls: new Map(), index: 0,
      paused: false, loaded: false, abort: new AbortController(), timer: 0,
    }
    s.audio.addEventListener('playing', () => { if (session.current === s) setPhase('playing') })
    s.audio.addEventListener('error', () => { if (session.current === s) fail(s.audio.error) })
    s.audio.addEventListener('ended', () => {
      if (session.current !== s) return
      s.loaded = false
      const next = s.index + 1
      const sameBlock = s.pieces[next]?.block === s.pieces[s.index].block
      s.timer = window.setTimeout(() => goTo(s, next), sameBlock ? 0 : PARAGRAPH_PAUSE_MS)
    })
    session.current = s
    setBlockCount(blocks.length)
    setPhase('waiting')
    goTo(s, 0)
  }, [articleRef, fail, goTo, title])

  const open = useCallback(async (status: Promise<SpeechStatus>) => {
    const turn = ++opening.current
    setError(null)
    setPhase('waiting')
    try {
      const current = await status
      if (turn !== opening.current) return
      setInstall(current)
      if (current.installed) begin()
      else setPhase(current.step ? 'installing' : 'missing')
    } catch (err) {
      if (turn === opening.current) fail(err)
    }
  }, [begin, fail])

  const toggle = useCallback(() => {
    const s = session.current
    if (!s) {
      void open(api.getSpeechStatus())
    } else if (s.paused) {
      s.paused = false
      setPhase(s.loaded ? 'playing' : 'waiting')
      if (s.loaded) play(s)
    } else {
      s.paused = true
      s.audio.pause()
      setPhase('paused')
    }
  }, [open, play])

  const startInstall = useCallback(() => void open(api.installSpeech()), [open])

  useEffect(() => {
    if (phase !== 'installing') return
    const timer = window.setTimeout(() => {
      const turn = opening.current
      api.getSpeechStatus().then((status) => {
        if (turn !== opening.current) return
        setInstall(status)
        if (status.installed) begin()
        else if (!status.step) setPhase('missing')
      }, (err: unknown) => { if (turn === opening.current) fail(err) })
    }, INSTALL_POLL_MS)
    return () => window.clearTimeout(timer)
  }, [phase, install, begin, fail])

  // Clicking a paragraph continues from there.
  const reading = phase === 'playing' || phase === 'paused' || phase === 'waiting'
  useEffect(() => {
    const article = articleRef.current
    if (!reading || !article) return
    const jump = (event: MouseEvent) => {
      const s = session.current
      if (!s || !(event.target instanceof Element) || window.getSelection()?.toString()) return
      const target = event.target
      const index = s.pieces.findIndex((piece) => s.blocks[piece.block]?.contains(target))
      if (index < 0) return
      // Drop what was being prepared for the old place.
      s.abort.abort()
      s.abort = new AbortController()
      s.urls.clear()
      s.audio.pause()
      s.paused = false
      goTo(s, index)
    }
    article.addEventListener('click', jump)
    return () => article.removeEventListener('click', jump)
  }, [articleRef, goTo, reading])

  useEffect(() => stop, [resetKey, stop])

  return { phase, block, blockCount, error, install, toggle, stop, startInstall }
}
