import { useEffect, useRef, useState } from 'react'
import * as api from '../api/client'
import type { StoryBibleSnapshot } from '../api/types'
import { useI18n } from '../i18n/useI18n'
import { formatApiError, type CodedApiError } from '../utils/apiErrors'
import { defaultCenter, flowerLayout, relationsOf } from '../utils/relationshipMap'
import { classifyProviderError } from '../utils/runtimeErrors'
import { Modal } from './Modals'

const COMPACT_LIMIT = 16

const shorten = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text)
const words = (name: string) => name.trim().split(/\s+/)
const shortName = (name: string) => shorten(words(name).slice(-2).join(' '), 16)
const initials = (name: string) => words(name).slice(-2).map((w) => w[0]).join('').toUpperCase()

export function RelationshipMap({
  bible,
  aiRunning,
  onRefresh,
  onClose,
}: {
  bible: StoryBibleSnapshot
  aiRunning: boolean
  onRefresh: () => Promise<void>
  onClose: () => void
}) {
  const { t, lang } = useI18n()
  const { characters, relationships: links } = bible
  const [center, setCenter] = useState(() => defaultCenter(links, characters))
  const [selected, setSelected] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [building, setBuilding] = useState(false)
  const [error, setError] = useState<{ title: string; detail?: string } | null>(null)
  const canvasRef = useRef<HTMLDivElement>(null)

  // On narrow screens the canvas scrolls sideways: start with the centre in view.
  useEffect(() => {
    const el = canvasRef.current
    if (el) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2
  }, [center, showAll])

  const relations = relationsOf(center, links, characters)
  const shown = showAll ? relations : relations.slice(0, COMPACT_LIMIT)
  const { width, height, points } = flowerLayout(shown.length)
  const unlabeled = links.filter((l) => !l.label).length

  function focusOn(name: string) {
    setCenter(name)
    setSelected(null)
    setShowAll(false)
  }

  async function build() {
    setError(null)
    setBuilding(true)
    try {
      await api.buildRelationshipMap()
      await onRefresh()
    } catch (err) {
      const text = formatApiError(err, lang)
      if ((err as CodedApiError).code) {
        setError({ title: text })
      } else {
        const provider = classifyProviderError(text, '', lang)
        setError({ title: provider.kind === 'error' ? t('relmapFailed') : provider.title, detail: text })
      }
    } finally {
      setBuilding(false)
    }
  }

  return (
    <Modal title={t('relmapTitle')} subtitle={t('relmapSubtitle')} onClose={onClose} className="relmap-modal">
      <div className="relmap-bar">
        <span>
          {building
            ? t('relmapBuilding')
            : aiRunning
              ? t('relmapWaitForAi')
              : unlabeled > 0
                ? t('relmapUnlabeled').replace('{n}', String(unlabeled))
                : t('relmapLabeled')}
        </span>
        <button
          type="button"
          className={`da-pill-btn ${unlabeled > 0 ? 'primary' : ''}`}
          disabled={building || aiRunning}
          onClick={() => void build()}
        >
          {unlabeled > 0 ? t('relmapBuild') : t('relmapRebuild')}
        </button>
      </div>
      {error && (
        <div className="form-error" role="alert">
          {error.title}
          {error.detail && <details><summary>{t('relmapErrorDetail')}</summary>{error.detail}</details>}
        </div>
      )}

      <div className="relmap">
        <div className="relmap-stage">
          <div className="relmap-canvas" ref={canvasRef}>
            <svg viewBox={`0 0 ${width} ${height}`} role="group" aria-label={`${t('relmapTitle')}: ${center}`}>
              {shown.map((r, i) => (
                <line
                  key={r.name}
                  className={`relmap-line ${selected === r.name ? 'on' : ''}`}
                  x1={width / 2}
                  y1={height / 2}
                  x2={points[i].x}
                  y2={points[i].y}
                />
              ))}
              {shown.map((r, i) => (
                <g
                  key={r.name}
                  className={`relmap-node ${selected === r.name ? 'on' : ''}`}
                  role="button"
                  tabIndex={0}
                  aria-pressed={selected === r.name}
                  aria-label={r.label ? `${r.name}, ${r.label}` : r.name}
                  onClick={() => setSelected(r.name)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' && e.key !== ' ') return
                    e.preventDefault()
                    setSelected(r.name)
                  }}
                >
                  <circle cx={points[i].x} cy={points[i].y} r={20} />
                  <text className="relmap-initials" x={points[i].x} y={points[i].y + 4}>{initials(r.name)}</text>
                  <text className="relmap-name" x={points[i].x} y={points[i].y + 37}>{shortName(r.name)}</text>
                  <text className="relmap-label" x={points[i].x} y={points[i].y + 53}>{shorten(r.label, 18)}</text>
                </g>
              ))}
              <g className="relmap-center">
                <circle cx={width / 2} cy={height / 2} r={44} />
                <text x={width / 2} y={height / 2 + 5}>{shorten(shortName(center), 12)}</text>
              </g>
            </svg>
          </div>
          {relations.length > COMPACT_LIMIT && (
            <button type="button" className="da-pill-btn relmap-more" onClick={() => setShowAll(!showAll)}>
              {showAll
                ? t('relmapShowLess')
                : t('relmapShowMore').replace('{n}', String(relations.length - COMPACT_LIMIT))}
            </button>
          )}
        </div>

        <div className="relmap-side">
          <h3>{center}</h3>
          <p className="relmap-count">
            {t('relmapCount').replace('{n}', String(relations.length))}
          </p>
          {relations.map((r) => (
            <details
              key={r.name}
              open={selected === r.name}
              ref={(el) => { if (el && selected === r.name) el.scrollIntoView({ block: 'nearest' }) }}
            >
              <summary
                onClick={(e) => {
                  e.preventDefault()
                  setSelected(selected === r.name ? null : r.name)
                }}
              >
                <b>{r.name}</b>
                {r.label && <span>{r.label}</span>}
              </summary>
              <p>{r.relation}</p>
              <div className="relmap-detail-foot">
                <span>{r.chapter > 0 ? t('relmapChapter').replace('{ch}', String(r.chapter)) : ''}</span>
                <button type="button" className="da-link-btn" onClick={() => focusOn(r.name)}>
                  {t('relmapFocus')}
                </button>
              </div>
            </details>
          ))}
        </div>
      </div>
    </Modal>
  )
}
