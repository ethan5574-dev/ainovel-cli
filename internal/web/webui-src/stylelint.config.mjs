import hoverPlugin from './stylelint-plugin-hover.mjs'

export default {
  plugins: [hoverPlugin],
  rules: {
    'ainovel/no-menu-gap': true,
    'ainovel/no-layout-shift-on-hover': true,
  },
}
