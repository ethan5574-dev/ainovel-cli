import assert from 'node:assert/strict'
import { localizeDiagnosticFinding } from './diagnosticsText.ts'

// GhostCharacter — writer-friendly Vietnamese, zero filenames or internal jargon.
const ghost = localizeDiagnosticFinding({
  Rule: 'GhostCharacter',
  Category: 'context',
  Severity: 'info',
  Title: 'Character disappearance: 4 core characters absent for a long time',
  Evidence: 'Lâm Quốc Bảo(last seen ch7, absent for 11 chapters); Trần Minh(never appeared in summary)',
  Suggestion: 'Submit intervention instructions directly in the input box, or downgrade their tier in characters.json.',
}, 'vi')
assert.equal(ghost.title, '4 nhân vật chính vắng mặt lâu')
assert.equal(
  ghost.evidence,
  'Lâm Quốc Bảo (từ chương 7, vắng 11 chương); Trần Minh (chưa xuất hiện trong tóm tắt chương nào)',
)
assert.equal(/characters\.json|input box/i.test(ghost.suggestion), false)

// CompassDrift — no "compass" or prompt filenames.
const compass = localizeDiagnosticFinding({
  Rule: 'CompassDrift',
  Category: 'planning',
  Severity: 'warning',
  Title: 'Long-form mode missing compass',
  Evidence: 'layered=true, completed=18, compass=nil',
  Suggestion: 'Check if architect-long.md contains instructions for compass creation.',
}, 'vi')
assert.equal(/compass|architect-long/i.test(`${compass.title} ${compass.evidence} ${compass.suggestion}`), false)
assert.equal(compass.evidence.includes('18'), true)

// StaleForeshadow — no "novel_context" or internal names.
const stale = localizeDiagnosticFinding({
  Rule: 'StaleForeshadow',
  Category: 'planning',
  Severity: 'warning',
  Title: 'Foreshadow stagnation: 2 items have not been advanced for over 5 chapters',
  Evidence: 'F01(planted ch2, 8 chapters passed); F02(planted ch3, 7 chapters passed)',
  Suggestion: 'Foreshadow reminders in novel_context might not have taken effect.',
}, 'vi')
assert.equal(/novel_context|foreshadow_ledger/i.test(`${stale.title} ${stale.evidence} ${stale.suggestion}`), false)
assert.equal(stale.evidence.includes('gieo ở chương 2, đã qua 8 chương'), true)

// WordCountAnomaly — uses ký tự (chars), not từ (words).
const words = localizeDiagnosticFinding({
  Rule: 'WordCountAnomaly',
  Category: 'quality',
  Severity: 'info',
  Title: 'Anomalous chapter word count (average 14172 words)',
  Evidence: 'ch5(3200 words,23%)',
  Suggestion: 'Check max_tokens.',
}, 'vi')
assert.equal(words.title.includes('ký tự'), true)
assert.equal(words.evidence.includes('ký tự'), true)
assert.equal(words.evidence.includes('Chương 5'), true)

// English mode also switches WordCountAnomaly wording to chars.
const wordsEn = localizeDiagnosticFinding({
  Rule: 'WordCountAnomaly',
  Category: 'quality',
  Severity: 'info',
  Title: 'Anomalous chapter word count (average 14172 words)',
  Evidence: 'ch5(3200 words,23%)',
  Suggestion: 'Check max_tokens.',
}, 'en')
assert.equal(wordsEn.title.includes('chars'), true)

console.log('diagnosticsText.test.mjs: all assertions passed')
