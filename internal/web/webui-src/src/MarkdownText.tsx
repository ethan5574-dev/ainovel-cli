import { memo, useMemo, useRef } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'

const grammar = unified().use(remarkParse).use(remarkGfm)
const plugins = [remarkGfm]
const Block = memo(function Block({ text }: { text: string }) {
  return <ReactMarkdown remarkPlugins={plugins} skipHtml>{text}</ReactMarkdown>
})

// Freeze completed blocks and reparse only the last two, following the reference renderer.
// The settled full parse resolves document-wide references and footnotes.
export function MarkdownText({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const state = useRef({ previous: '', offset: 0, blocks: [] as { key: number; text: string }[] })
  // Intentional: remove terminal escape sequences and non-printing control bytes only.
  // eslint-disable-next-line no-control-regex
  const clean = useMemo(() => text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\r\n?/g, '\n'), [text])
  if (!streaming) return <div className="markdown"><Block text={clean} /></div>
  const current = state.current
  if (!clean.startsWith(current.previous)) {
    current.offset = 0
    current.blocks = []
  }
  if (clean !== current.previous) {
    const tail = clean.slice(current.offset)
    const nodes = grammar.parse(tail).children
    const stable = nodes.slice(0, Math.max(0, nodes.length - 2))
    let end = 0
    for (const node of stable) {
      const stop = node.position?.end.offset
      if (stop === undefined) break
      current.blocks.push({ key: current.offset + end, text: tail.slice(end, stop) })
      end = stop
    }
    current.offset += end
    current.previous = clean
  }
  return <div className="markdown">{current.blocks.map((block) => <Block key={block.key} text={block.text} />)}<Block key={current.offset} text={clean.slice(current.offset)} /></div>
}
