// Pure, dependency-free width calculation helpers for the Story Reference drawer (spec N16).
// Kept free of React/DOM imports so Node 24 can import and test it directly.

export const DEFAULT_DRAWER_WIDTH = 340
export const MIN_DRAWER_WIDTH = 300
export const MAX_DRAWER_WIDTH = 720
export const MIN_MAIN_WIDTH = 480
export const DOCKED_BREAKPOINT = 1280
export const RESIZE_HANDLE_BREAKPOINT = 768
export const SIDEBAR_WIDTH = 268
export const KEYBOARD_STEP = 16

export function getMaxDrawerWidth(viewportWidth: number, sidebarWidth = 0): number {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return MAX_DRAWER_WIDTH
  }
  const available =
    viewportWidth >= DOCKED_BREAKPOINT
      ? Math.floor(viewportWidth - Math.max(0, sidebarWidth) - MIN_MAIN_WIDTH)
      : Math.floor(viewportWidth * 0.92)
  return Math.max(MIN_DRAWER_WIDTH, Math.min(MAX_DRAWER_WIDTH, available))
}

export function clampDrawerWidth(
  desiredWidth: number,
  viewportWidth: number,
  sidebarWidth = 0,
): number {
  const base = Number.isFinite(desiredWidth) ? desiredWidth : DEFAULT_DRAWER_WIDTH
  const maxWidth = getMaxDrawerWidth(viewportWidth, sidebarWidth)
  return Math.round(Math.min(maxWidth, Math.max(MIN_DRAWER_WIDTH, base)))
}

export function stepDrawerWidthFromKey(
  key: string,
  currentWidth: number,
  viewportWidth: number,
  sidebarWidth = 0,
): number | null {
  switch (key) {
    case 'ArrowLeft':
      return clampDrawerWidth(currentWidth + KEYBOARD_STEP, viewportWidth, sidebarWidth)
    case 'ArrowRight':
      return clampDrawerWidth(currentWidth - KEYBOARD_STEP, viewportWidth, sidebarWidth)
    case 'Home':
      return clampDrawerWidth(MIN_DRAWER_WIDTH, viewportWidth, sidebarWidth)
    case 'End':
      return getMaxDrawerWidth(viewportWidth, sidebarWidth)
    case 'Enter':
      return clampDrawerWidth(DEFAULT_DRAWER_WIDTH, viewportWidth, sidebarWidth)
    default:
      return null
  }
}
