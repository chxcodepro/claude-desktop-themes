// Claude Desktop 6.28899 and later load no extension from the React DevTools slot, so the mod paints through
// Claude Code's own theme API instead: $.theme.set with a palette made from the theme's colors, and, where the
// person's theme has one, a scene (<id>.svg in their themes folder) drawn behind the chat.
import type { ThemeSetArgs } from 'claude-code'

import type { Theme } from '../types'
import { makeColors } from './make-colors.js'

// what a scene may be: the engine refuses a Backdrop Svg over this many characters
export const SCENE_MAX = 131072

const rgb = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
const toHex = (c: number[]) => `#${c.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`
// a, moved toward b by k (0…1)
export const mix = (a: string, b: string, k: number) => {
  const x = rgb(a), y = rgb(b)
  return toHex(x.map((v, i) => v + (y[i]! - v) * k))
}
const luminance = (h: string) => {
  const [r, g, b] = rgb(h).map(v => {
    const c = v / 255
    return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4
  })
  return .2126 * r! + .7152 * g! + .0722 * b!
}
export const isDark = (t: Theme) => !!t.bg && luminance(t.bg) < .4

// the status colors, kept red, green, amber and violet; the design system sets their lightness
const ROLES = {
  dark: { danger: '#e5737f', success: '#7cc58f', warning: '#e0b25c', pro: '#b18be0' },
  light: { danger: '#b3392f', success: '#4e7d3a', warning: '#a86f14', pro: '#6d4f94' },
}
const UNPAINTED = "Desktop won't paint"

// a whole palette from a theme's three colors, for one mode: its own. Each try keeps the surfaces closer together
// and the muted text stronger, until Desktop would paint it
export const colorsOf = (t: Theme) => {
  if (!t.bg || !t.text || !t.accent) return undefined
  const { bg, text, accent } = t
  const dark = isDark(t)
  for (const step of [.045, .03, .018]) {
    const anchors = dark
      ? {
          'surface-0': bg, 'surface-1': mix(bg, text, step), 'surface-2': mix(bg, text, step * 2),
          'surface-3': mix(bg, text, step * 2.6), 'text-primary': text,
          'text-secondary': mix(text, bg, .2), 'text-muted': mix(text, bg, .34 - step * 2),
        }
      : {
          'surface-0': bg, 'surface-1': mix(bg, '#ffffff', step * 9), 'surface-2': mix(bg, '#ffffff', step * 16),
          'surface-3': mix(bg, '#ffffff', step * 16), 'text-primary': text,
          'text-secondary': mix(text, bg, .2), 'text-muted': mix(text, bg, .34 - step * 2),
        }
    try {
      const made = makeColors({
        label: t.name,
        roles: { accent, ...ROLES[dark ? 'dark' : 'light'] },
        [dark ? 'dark' : 'light']: { gray: { anchors } },
        only: dark ? 'dark' : 'light',
      })
      if (!made.problems.some(p => p.startsWith(UNPAINTED))) return made.theme
    } catch {}
  }
  return undefined
}

// what $.theme.set gets for a theme: its palette, and its scene behind frosted panels tinted with its page color
export const lookOf = (t: Theme, hasScene: boolean): ThemeSetArgs | undefined => {
  const colors = colorsOf(t)
  const backdrop = hasScene ? { scene: t.id, glass: { blur: 14, tint: t.bg, opacity: .5 } } : undefined
  if (!colors && !backdrop) return undefined
  return { ...(colors && { colors }), ...(backdrop && { backdrop }) }
}

// a scene the engine can draw: an <svg> under the size cap, with no picture, script or outside link in it
export const sceneOk = (svg: string) =>
  svg.length <= SCENE_MAX && /^\s*<svg[\s>]/.test(svg) && !/<(image|script|foreignObject)\b|href\s*=/i.test(svg)
