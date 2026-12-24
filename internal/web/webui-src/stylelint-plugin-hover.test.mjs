import assert from 'node:assert/strict'
import stylelint from 'stylelint'
import config from './stylelint.config.mjs'

async function lintCSS(code) {
  const res = await stylelint.lint({ code, config })
  return res.results[0].warnings
}

// Bad cases must fail.
for (const [name, css, expectedRule] of [
  ['menu gap', '.da-menu { display: flex; gap: 2px; }', 'ainovel/no-menu-gap'],
  ['menu row-gap', '.action-menu { row-gap: 4px; }', 'ainovel/no-menu-gap'],
  ['menu item vertical margin', '.da-menu-item { margin-top: 2px; }', 'ainovel/no-menu-gap'],
  ['menu item shorthand vertical margin', '.da-menu-item { margin: 4px 0; }', 'ainovel/no-menu-gap'],
  ['hover translate', '.btn:hover { transform: translateY(-1px); }', 'ainovel/no-layout-shift-on-hover'],
  ['hover scale', '.card:hover { transform: scale(1.02); }', 'ainovel/no-layout-shift-on-hover'],
  ['hover padding', '.btn:hover { padding: 8px 12px; }', 'ainovel/no-layout-shift-on-hover'],
  ['hover margin', '.btn:hover { margin-top: 2px; }', 'ainovel/no-layout-shift-on-hover'],
  ['hover border-width', '.btn:hover { border-width: 2px; }', 'ainovel/no-layout-shift-on-hover'],
  ['hover font-size', '.btn:hover { font-size: 14px; }', 'ainovel/no-layout-shift-on-hover'],
  ['hover font-weight', '.btn:hover { font-weight: 700; }', 'ainovel/no-layout-shift-on-hover'],
  ['hover width', '.btn:hover { width: 120px; }', 'ainovel/no-layout-shift-on-hover'],
  ['hover height', '.btn:hover { height: 40px; }', 'ainovel/no-layout-shift-on-hover'],
  ['hover standalone translate', '.x:hover { translate: 0 -2px; }', 'ainovel/no-layout-shift-on-hover'],
  ['hover standalone scale', '.x:hover { scale: 1.05; }', 'ainovel/no-layout-shift-on-hover'],
]) {
  const warnings = await lintCSS(css)
  assert.ok(
    warnings.some((w) => w.rule === expectedRule),
    `expected ${expectedRule} for "${name}", got: ${JSON.stringify(warnings)}`,
  )
}

// Good cases must pass cleanly.
for (const [name, css] of [
  ['menu without gap', '.da-menu { display: flex; flex-direction: column; padding: 6px; }'],
  ['menu item horizontal margin only', '.da-menu-item { margin: 0 4px; padding: 8px 10px; }'],
  ['menu column-gap allowed', '.da-menu { column-gap: 4px; }'],
  ['hover colors/shadow allowed', '.btn:hover { background: #eee; border-color: #999; box-shadow: 0 2px 4px #0001; opacity: 0.9; }'],
  ['hover pseudo-element allowed', '.da-drawer-resizer:hover::before { width: 2px; background: red; transform: scaleX(1.2); }'],
]) {
  const warnings = await lintCSS(css)
  assert.equal(warnings.length, 0, `expected 0 warnings for "${name}", got: ${JSON.stringify(warnings)}`)
}

console.log('PASS: stylelint-plugin-hover (15 bad cases flagged, 5 good cases clean)')
