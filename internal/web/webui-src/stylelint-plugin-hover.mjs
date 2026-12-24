import stylelint from 'stylelint'

const { createPlugin, utils } = stylelint

const NO_MENU_GAP_RULE = 'ainovel/no-menu-gap'
const NO_HOVER_SHIFT_RULE = 'ainovel/no-layout-shift-on-hover'

const menuGapMessages = utils.ruleMessages(NO_MENU_GAP_RULE, {
  gap: (selector, prop) =>
    `Menu container "${selector}" must not use "${prop}". Gaps create dead hover zones that flicker; keep hit areas contiguous and use padding/background-clip or ::before instead.`,
  verticalMargin: (selector, prop) =>
    `Menu item "${selector}" must not use vertical "${prop}". Vertical margins create dead hover zones that flicker; use padding inside the item instead.`,
})

const hoverShiftMessages = utils.ruleMessages(NO_HOVER_SHIFT_RULE, {
  forbidden: (selector, prop) =>
    `Hover rule "${selector}" must not change "${prop}" on the element itself because shifting or resizing under the pointer causes flicker. Use background, color, border-color, box-shadow, opacity, or a ::before/::after pseudo-element instead.`,
})

const FORBIDDEN_HOVER_PROPS = new Set([
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'margin-block',
  'margin-block-start',
  'margin-block-end',
  'margin-inline',
  'margin-inline-start',
  'margin-inline-end',
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'padding-block',
  'padding-block-start',
  'padding-block-end',
  'padding-inline',
  'padding-inline-start',
  'padding-inline-end',
  'border-width',
  'border-top-width',
  'border-right-width',
  'border-bottom-width',
  'border-left-width',
  'border-block-width',
  'border-inline-width',
  'font-size',
  'font-weight',
  'width',
  'height',
  'translate',
  'scale',
])

function splitSelectors(raw) {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

function isMenuContainerSelector(sel) {
  return /\.[a-zA-Z0-9_-]*-menu(?=$|[\s.:#[>+~])/.test(sel)
}

function isMenuItemSelector(sel) {
  return /\.[a-zA-Z0-9_-]*-menu-item(?=$|[\s.:#[>+~])/.test(sel)
}

function hasVerticalMargin(prop, value) {
  const p = prop.toLowerCase()
  if (
    p === 'margin-top' ||
    p === 'margin-bottom' ||
    p === 'margin-block' ||
    p === 'margin-block-start' ||
    p === 'margin-block-end'
  ) {
    return value.trim() !== '0' && value.trim() !== '0px'
  }
  if (p === 'margin') {
    const parts = value.trim().split(/\s+/)
    const top = parts[0] || '0'
    const bottom = parts.length >= 3 ? parts[2] : top
    const isZero = (v) => v === '0' || v === '0px'
    return !isZero(top) || !isZero(bottom)
  }
  return false
}

function targetsPseudoElement(sel) {
  return /::?(before|after)\b/i.test(sel)
}

const noMenuGapRule = (primary) => (root, result) => {
  if (!primary) return
  root.walkRules((rule) => {
    const selectors = splitSelectors(rule.selector)
    const menuContainer = selectors.find((s) => isMenuContainerSelector(s) && !isMenuItemSelector(s))
    const menuItem = selectors.find((s) => isMenuItemSelector(s))
    if (!menuContainer && !menuItem) return

    rule.walkDecls((decl) => {
      const prop = decl.prop.toLowerCase()
      if (menuContainer && (prop === 'gap' || prop === 'row-gap')) {
        utils.report({
          ruleName: NO_MENU_GAP_RULE,
          result,
          node: decl,
          message: menuGapMessages.gap(menuContainer, prop),
        })
      }
      if (menuItem && hasVerticalMargin(prop, decl.value)) {
        utils.report({
          ruleName: NO_MENU_GAP_RULE,
          result,
          node: decl,
          message: menuGapMessages.verticalMargin(menuItem, prop),
        })
      }
    })
  })
}

noMenuGapRule.ruleName = NO_MENU_GAP_RULE
noMenuGapRule.messages = menuGapMessages

const noHoverShiftRule = (primary) => (root, result) => {
  if (!primary) return
  root.walkRules((rule) => {
    const hoverSelectors = splitSelectors(rule.selector).filter(
      (sel) => /:hover\b/i.test(sel) && !targetsPseudoElement(sel),
    )
    if (hoverSelectors.length === 0) return

    rule.walkDecls((decl) => {
      const prop = decl.prop.toLowerCase()
      const val = decl.value.toLowerCase()
      const isBadTransform = prop === 'transform' && /\b(translate|scale)[xyz3d]*\s*\(/i.test(val)
      const isBadBorderShorthand = prop === 'border' && /\b\d+(\.\d+)?(px|em|rem)\b/i.test(val)
      if (FORBIDDEN_HOVER_PROPS.has(prop) || isBadTransform || isBadBorderShorthand) {
        utils.report({
          ruleName: NO_HOVER_SHIFT_RULE,
          result,
          node: decl,
          message: hoverShiftMessages.forbidden(hoverSelectors[0], prop),
        })
      }
    })
  })
}

noHoverShiftRule.ruleName = NO_HOVER_SHIFT_RULE
noHoverShiftRule.messages = hoverShiftMessages

export default [
  createPlugin(NO_MENU_GAP_RULE, noMenuGapRule),
  createPlugin(NO_HOVER_SHIFT_RULE, noHoverShiftRule),
]
