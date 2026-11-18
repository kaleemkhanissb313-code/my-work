import { escapeHtml } from '@/lib/html'

/* ---------------------------------------------------------------------------------------------
 * Drawing model: pure data + SVG generation + editing operations. No DOM / React in here so it is
 * unit-testable. A drawing is a list of objects stored in the document as JSON (editable) and
 * rendered to an SVG image (what the document, print/PDF and Word export actually show).
 * ------------------------------------------------------------------------------------------- */

export type ShapeKind = 'rect' | 'square' | 'rounded' | 'circle' | 'oval' | 'triangle' | 'rtriangle' | 'diamond' | 'pentagon' | 'hexagon' | 'octagon'
  | 'star' | 'heart' | 'cloud' | 'moon' | 'sun' | 'parallelogram' | 'trapezoid' | 'cross' | 'arrowBlock' | 'chevron'
export type TextKind = 'text' | 'sticky' | 'callout' | 'bubble' | 'label' | 'comment'
export type LineKind = 'straight' | 'curved' | 'elbow'
export type PenTool = 'pencil' | 'pen' | 'highlighter' | 'brush' | 'free'
export type ChartKind = 'bar' | 'hbar' | 'line' | 'area' | 'pie' | 'donut'
export type DiagramKind = 'flowchart' | 'mindmap' | 'orgchart' | 'process' | 'timeline' | 'venn'
export type Dash = 'solid' | 'dashed' | 'dotted'

export const SHAPE_KINDS: ShapeKind[] = ['rect', 'square', 'rounded', 'circle', 'oval', 'triangle', 'rtriangle', 'diamond', 'pentagon', 'hexagon', 'octagon', 'star', 'heart', 'cloud', 'moon', 'sun', 'parallelogram', 'trapezoid', 'cross', 'arrowBlock', 'chevron']
export const TEXT_KINDS: TextKind[] = ['text', 'sticky', 'callout', 'bubble', 'label', 'comment']
export const CHART_COLORS = ['#0e6245', '#d4af37', '#2563eb', '#dc2626', '#7c3aed', '#0891b2']

interface Base {
  id: string; x: number; y: number; w: number; h: number
  /** Rotation in degrees (clockwise) about the centre. */
  rot: number
  fx: boolean; fy: boolean
  fill: string; stroke: string; sw: number
  /** Opacity 0.05–1. */
  op: number
  dash: Dash
  locked: boolean
  /** Group id ('' = ungrouped). */
  group: string
}
export interface ShapeObj extends Base { t: 'shape'; kind: ShapeKind | TextKind; text: string; fs: number; tc: string; deco: '' | 'underline' | 'strike' }
/** A line runs from the top-left to the bottom-right of its box (flips choose the other diagonal). `head` = arrow at the end, `tail` = arrow at the start. */
export interface LineObj extends Base { t: 'line'; kind: LineKind; head: boolean; tail: boolean }
/** Freehand stroke; `pts` are 0–1 coordinates inside the box so it scales with resizing. */
export interface PathObj extends Base { t: 'path'; pen: PenTool; pts: number[][] }
export interface ChartObj extends Base { t: 'chart'; kind: ChartKind; title: string; labels: string[]; series: { name: string; values: number[]; color: string }[] }
export type Obj = ShapeObj | LineObj | PathObj | ChartObj
export interface Pt { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }

export const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3)
const r = (n: number) => Math.round(n * 100) / 100
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

/* ---------------------------------- validation ---------------------------------- */
export function safeColor(c: unknown, fallback: string): string {
  return typeof c === 'string' && /^(none|#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\))$/i.test(c.trim()) ? c.trim() : fallback
}
const num = (v: unknown, d: number, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, min, max) : d)
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d)

/** Parse stored JSON (or an array) into clean objects. Anything unexpected is dropped or clamped, so stored HTML can never inject markup. */
export function parseObjects(raw: unknown): Obj[] {
  let arr: unknown = raw
  if (typeof raw === 'string') { try { arr = JSON.parse(raw) } catch { return [] } }
  if (!Array.isArray(arr)) return []
  const out: Obj[] = []
  for (const it of arr.slice(0, 500)) {
    if (!it || typeof it !== 'object') continue
    const o = it as Record<string, unknown>
    const base: Base = {
      id: str(o.id, 24).replace(/[^\w-]/g, '') || uid(), x: num(o.x, 0, -5000, 5000), y: num(o.y, 0, -5000, 5000), w: num(o.w, 100, 0, 5000), h: num(o.h, 80, 0, 5000),
      rot: num(o.rot, 0, -720, 720), fx: o.fx === true, fy: o.fy === true, fill: safeColor(o.fill, 'none'), stroke: safeColor(o.stroke, '#111827'),
      sw: num(o.sw, 2, 0, 40), op: num(o.op, 1, 0.05, 1), dash: oneOf(o.dash, ['solid', 'dashed', 'dotted'] as const, 'solid'), locked: o.locked === true,
      group: str(o.group, 24).replace(/[^\w-]/g, ''),
    }
    if (o.t === 'shape') out.push({ ...base, t: 'shape', kind: oneOf(o.kind, [...SHAPE_KINDS, ...TEXT_KINDS] as const, 'rect'), text: str(o.text, 2000), fs: num(o.fs, 16, 6, 120), tc: safeColor(o.tc, '#111827'), deco: oneOf(o.deco, ['', 'underline', 'strike'] as const, '') })
    else if (o.t === 'line') out.push({ ...base, t: 'line', kind: oneOf(o.kind, ['straight', 'curved', 'elbow'] as const, 'straight'), head: o.head === true, tail: o.tail === true })
    else if (o.t === 'path') {
      const pts = Array.isArray(o.pts) ? (o.pts.slice(0, 2000) as unknown[]).filter((p): p is number[] => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && Number.isFinite(n))) : []
      if (pts.length) out.push({ ...base, t: 'path', pen: oneOf(o.pen, ['pencil', 'pen', 'highlighter', 'brush', 'free'] as const, 'pen'), pts })
    } else if (o.t === 'chart') {
      const labels = (Array.isArray(o.labels) ? o.labels : []).slice(0, 40).map((l) => str(l, 40))
      const series = (Array.isArray(o.series) ? o.series : []).slice(0, 6).map((s, i) => {
        const so = (s ?? {}) as Record<string, unknown>
        const values = (Array.isArray(so.values) ? so.values : []).slice(0, 40).map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0))
        while (values.length < labels.length) values.push(0)
        return { name: str(so.name, 40), values: values.slice(0, labels.length), color: safeColor(so.color, CHART_COLORS[i % CHART_COLORS.length]) }
      })
      out.push({ ...base, t: 'chart', kind: oneOf(o.kind, ['bar', 'hbar', 'line', 'area', 'pie', 'donut'] as const, 'bar'), title: str(o.title, 120), labels, series })
    }
  }
  return out
}

/* ---------------------------------- constructors ---------------------------------- */
const mk = (p: Partial<Base>): Base => ({ id: uid(), x: 0, y: 0, w: 120, h: 90, rot: 0, fx: false, fy: false, fill: '#dbeafe', stroke: '#1d4ed8', sw: 2, op: 1, dash: 'solid', locked: false, group: '', ...p })

export const TEXT_DEFAULTS: Record<TextKind, { w: number; h: number; text: string; fill: string; stroke: string; sw: number; tc: string; fs: number }> = {
  text: { w: 180, h: 44, text: 'Text', fill: 'none', stroke: 'none', sw: 0, tc: '#111827', fs: 20 },
  sticky: { w: 170, h: 150, text: 'Note', fill: '#fde68a', stroke: '#f59e0b', sw: 1, tc: '#78350f', fs: 16 },
  callout: { w: 200, h: 120, text: 'Callout', fill: '#ffffff', stroke: '#0e6245', sw: 2, tc: '#111827', fs: 16 },
  bubble: { w: 200, h: 120, text: 'Hello!', fill: '#ffffff', stroke: '#1d4ed8', sw: 2, tc: '#111827', fs: 16 },
  label: { w: 38, h: 38, text: '1', fill: '#0e6245', stroke: '#0e6245', sw: 1, tc: '#ffffff', fs: 18 },
  comment: { w: 200, h: 110, text: 'Comment', fill: '#fef3c7', stroke: '#d97706', sw: 1.5, tc: '#78350f', fs: 15 },
}

export function newShape(kind: ShapeKind | TextKind, x: number, y: number, w: number, h: number, extra: Partial<ShapeObj> = {}): ShapeObj {
  const td = (TEXT_KINDS as string[]).includes(kind) ? TEXT_DEFAULTS[kind as TextKind] : null
  return {
    ...mk({ x, y, w, h, fill: td?.fill ?? '#dbeafe', stroke: td?.stroke ?? '#1d4ed8', sw: td?.sw ?? 2 }),
    t: 'shape', kind, text: td?.text ?? '', fs: td?.fs ?? 16, tc: td?.tc ?? '#111827', deco: '', ...extra,
  }
}
export function newLine(x: number, y: number, w: number, h: number, extra: Partial<LineObj> = {}): LineObj {
  return { ...mk({ x, y, w, h, fill: 'none', stroke: '#111827', sw: 3 }), t: 'line', kind: 'straight', head: false, tail: false, ...extra }
}
/** A line between two points (box + flips chosen so the line really runs a → b). */
export function lineBetween(a: Pt, b: Pt, extra: Partial<LineObj> = {}): LineObj {
  return newLine(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y), { fx: b.x < a.x, fy: b.y < a.y, ...extra })
}
export function newChart(kind: ChartKind, x: number, y: number): ChartObj {
  const pie = kind === 'pie' || kind === 'donut'
  return {
    ...mk({ x, y, w: pie ? 340 : 440, h: 290, fill: '#ffffff', stroke: '#e5e7eb', sw: 1 }), t: 'chart', kind,
    title: pie ? 'Share' : 'Results',
    labels: pie ? ['A', 'B', 'C', 'D'] : ['Q1', 'Q2', 'Q3', 'Q4'],
    series: pie ? [{ name: 'Share', values: [30, 25, 25, 20], color: CHART_COLORS[0] }]
      : [{ name: 'Series 1', values: [12, 19, 14, 22], color: CHART_COLORS[0] }, { name: 'Series 2', values: [8, 11, 16, 13], color: CHART_COLORS[1] }],
  }
}

export const PEN_STYLES: Record<PenTool, { sw: number; op: number; stroke: string }> = {
  pencil: { sw: 1.5, op: 1, stroke: '#374151' },
  pen: { sw: 3, op: 1, stroke: '#111827' },
  highlighter: { sw: 16, op: 0.4, stroke: '#facc15' },
  brush: { sw: 9, op: 0.85, stroke: '#0e6245' },
  free: { sw: 3, op: 1, stroke: '#1d4ed8' },
}
export function newPath(pen: PenTool, points: Pt[]): PathObj | null {
  if (!points.length) return null
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y)
  const minX = Math.min(...xs), minY = Math.min(...ys)
  const w = Math.max(Math.max(...xs) - minX, 1), h = Math.max(Math.max(...ys) - minY, 1)
  const step = Math.max(1, Math.ceil(points.length / 400))
  const pts = points.filter((_, i) => i % step === 0 || i === points.length - 1).map((p) => [Math.round(((p.x - minX) / w) * 1000) / 1000, Math.round(((p.y - minY) / h) * 1000) / 1000])
  const st = PEN_STYLES[pen]
  return { ...mk({ x: minX, y: minY, w, h, fill: 'none', stroke: st.stroke, sw: st.sw, op: st.op }), t: 'path', pen, pts }
}

/* ---------------------------------- geometry ---------------------------------- */
const poly = (pts: [number, number][]) => `M${pts.map(([x, y]) => `${r(x)} ${r(y)}`).join('L')}Z`
const regular = (n: number, w: number, h: number, startDeg: number) =>
  poly(Array.from({ length: n }, (_, i) => { const a = ((startDeg + (360 * i) / n) * Math.PI) / 180; return [w / 2 + (w / 2) * Math.cos(a), h / 2 + (h / 2) * Math.sin(a)] as [number, number] }))
const ellipse = (w: number, h: number) => `M0 ${r(h / 2)}A${r(w / 2)} ${r(h / 2)} 0 1 0 ${r(w)} ${r(h / 2)}A${r(w / 2)} ${r(h / 2)} 0 1 0 0 ${r(h / 2)}Z`
/** Scale a path written in 0–1 units (absolute M/L/C/Q/Z only) to w × h. */
function scalePath(d: string, w: number, h: number) {
  let i = 0
  return d.replace(/([MLCQZ])|(-?\d*\.?\d+)/g, (m, cmd) => { if (cmd) { i = 0; return cmd } const v = parseFloat(m) * (i % 2 === 0 ? w : h); i++; return String(r(v)) })
}
const HEART = 'M.5 .92C.1 .62 -.02 .3 .2 .12C.35 0 .5 .1 .5 .26C.5 .1 .65 0 .8 .12C1.02 .3 .9 .62 .5 .92Z'
const CLOUD = 'M.25 .85C.05 .85 0 .55 .18 .5C.12 .25 .38 .12 .52 .3C.62 .1 .9 .18 .86 .45C1.02 .5 1 .85 .78 .85Z'
const MOON = 'M.62 .04C.3 .1 .12 .32 .12 .55C.12 .8 .32 .97 .62 .96C.4 .85 .34 .66 .4 .46C.45 .26 .52 .12 .62 .04Z'
const roundedRect = (w: number, h: number, rad: number, bodyH = h) =>
  `M${r(rad)} 0H${r(w - rad)}Q${r(w)} 0 ${r(w)} ${r(rad)}V${r(bodyH - rad)}Q${r(w)} ${r(bodyH)} ${r(w - rad)} ${r(bodyH)}H${r(rad)}Q0 ${r(bodyH)} 0 ${r(bodyH - rad)}V${r(rad)}Q0 0 ${r(rad)} 0Z`

export function shapePath(kind: ShapeKind | TextKind, w: number, h: number): string {
  switch (kind) {
    case 'rounded': return roundedRect(w, h, Math.min(w, h) * 0.2)
    case 'circle': case 'oval': case 'label': return ellipse(w, h)
    case 'triangle': return poly([[w / 2, 0], [w, h], [0, h]])
    case 'rtriangle': return poly([[0, 0], [0, h], [w, h]])
    case 'diamond': return poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]])
    case 'pentagon': return regular(5, w, h, -90)
    case 'hexagon': return regular(6, w, h, 0)
    case 'octagon': return regular(8, w, h, -67.5)
    case 'star': return poly(Array.from({ length: 10 }, (_, i) => { const a = ((-90 + 36 * i) * Math.PI) / 180; const k = i % 2 ? 0.4 : 1; return [w / 2 + (w / 2) * k * Math.cos(a), h / 2 + (h / 2) * k * Math.sin(a)] as [number, number] }))
    case 'heart': return scalePath(HEART, w, h)
    case 'cloud': return scalePath(CLOUD, w, h)
    case 'moon': return scalePath(MOON, w, h)
    case 'sun': {
      const cx = w / 2, cy = h / 2, rad = Math.min(w, h) * 0.2
      let d = `M${r(cx - rad)} ${r(cy)}A${r(rad)} ${r(rad)} 0 1 0 ${r(cx + rad)} ${r(cy)}A${r(rad)} ${r(rad)} 0 1 0 ${r(cx - rad)} ${r(cy)}Z`
      for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; d += `M${r(cx + Math.cos(a) * Math.min(w, h) * 0.3)} ${r(cy + Math.sin(a) * Math.min(w, h) * 0.3)}L${r(cx + Math.cos(a) * Math.min(w, h) * 0.48)} ${r(cy + Math.sin(a) * Math.min(w, h) * 0.48)}` }
      return d
    }
    case 'parallelogram': return poly([[w * 0.2, 0], [w, 0], [w * 0.8, h], [0, h]])
    case 'trapezoid': return poly([[w * 0.2, 0], [w * 0.8, 0], [w, h], [0, h]])
    case 'cross': return poly([[w / 3, 0], [(2 * w) / 3, 0], [(2 * w) / 3, h / 3], [w, h / 3], [w, (2 * h) / 3], [(2 * w) / 3, (2 * h) / 3], [(2 * w) / 3, h], [w / 3, h], [w / 3, (2 * h) / 3], [0, (2 * h) / 3], [0, h / 3], [w / 3, h / 3]])
    case 'arrowBlock': return poly([[0, h * 0.25], [w * 0.6, h * 0.25], [w * 0.6, 0], [w, h / 2], [w * 0.6, h], [w * 0.6, h * 0.75], [0, h * 0.75]])
    case 'chevron': return poly([[0, 0], [w * 0.7, 0], [w, h / 2], [w * 0.7, h], [0, h], [w * 0.3, h / 2]])
    case 'sticky': return poly([[0, 0], [w, 0], [w, h * 0.78], [w * 0.78, h], [0, h]])
    case 'callout': return poly([[0, 0], [w, 0], [w, h * 0.75], [w * 0.45, h * 0.75], [w * 0.2, h], [w * 0.28, h * 0.75], [0, h * 0.75]])
    case 'bubble': case 'comment': {
      const rad = Math.min(w, h) * 0.2, bh = h * 0.75
      return `M${r(rad)} 0H${r(w - rad)}Q${r(w)} 0 ${r(w)} ${r(rad)}V${r(bh - rad)}Q${r(w)} ${r(bh)} ${r(w - rad)} ${r(bh)}H${r(w * 0.45)}L${r(w * 0.22)} ${r(h)}L${r(w * 0.3)} ${r(bh)}H${r(rad)}Q0 ${r(bh)} 0 ${r(bh - rad)}V${r(rad)}Q0 0 ${r(rad)} 0Z`
    }
    default: return `M0 0H${r(w)}V${r(h)}H0Z` // rect, square, text
  }
}

export function wrapText(text: string, maxW: number, fs: number): string[] {
  const per = Math.max(1, Math.floor(maxW / (fs * 0.55)))
  const lines: string[] = []
  for (const para of text.split('\n')) {
    let cur = ''
    for (const word of para.split(/\s+/)) {
      if (!word) continue
      let wd = word
      while (wd.length > per) { if (cur) { lines.push(cur); cur = '' } lines.push(wd.slice(0, per)); wd = wd.slice(per) }
      if (!cur) cur = wd
      else if (cur.length + 1 + wd.length <= per) cur += ` ${wd}`
      else { lines.push(cur); cur = wd }
    }
    lines.push(cur)
  }
  return lines
}

/** Endpoints of a line in drawing coordinates (rotation + flips applied). */
export function lineEnds(o: LineObj): [Pt, Pt] {
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2
  const rad = (o.rot * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad)
  const pt = (lx: number, ly: number): Pt => {
    const dx = (o.fx ? -1 : 1) * lx, dy = (o.fy ? -1 : 1) * ly
    return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos }
  }
  return [pt(-o.w / 2, -o.h / 2), pt(o.w / 2, o.h / 2)]
}
/** Replace a line's endpoints (resets rotation; flips follow the new direction). */
export function lineFromPoints(o: LineObj, a: Pt, b: Pt): LineObj {
  return { ...o, x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y), fx: b.x < a.x, fy: b.y < a.y, rot: 0 }
}

/** Axis-aligned bounds of the (rotated) object. */
export function bbox(o: Obj): Rect {
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2
  const rad = (o.rot * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad)
  const xs: number[] = [], ys: number[] = []
  for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const lx = (dx * o.w) / 2, ly = (dy * o.h) / 2; xs.push(cx + lx * cos - ly * sin); ys.push(cy + lx * sin + ly * cos) }
  const x = Math.min(...xs), y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}
export function unionBox(objs: Obj[]): Rect | null {
  if (!objs.length) return null
  const bs = objs.map(bbox)
  const x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y))
  return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y }
}

/* ---------------------------------- SVG rendering ---------------------------------- */
const dashAttr = (dash: Dash, sw: number) => (dash === 'dashed' ? ` stroke-dasharray="${r(sw * 3 + 2)} ${r(sw * 2 + 2)}"` : dash === 'dotted' ? ` stroke-dasharray="0.1 ${r(sw * 2 + 3)}" stroke-linecap="round"` : '')

function arrowHead(p: Pt, angle: number, sw: number, color: string) {
  const s = 8 + sw * 2.2
  const b = (d: number) => `${r(p.x + s * Math.cos(angle + Math.PI + d))} ${r(p.y + s * Math.sin(angle + Math.PI + d))}`
  return `<path d="M${r(p.x)} ${r(p.y)}L${b(0.45)}L${b(-0.45)}Z" fill="${color}" stroke="${color}" stroke-width="1" stroke-linejoin="round"/>`
}
function linePathD(o: LineObj) {
  const { w, h } = o
  if (o.kind === 'curved') return `M0 0C${r(w / 2)} 0 ${r(w / 2)} ${r(h)} ${r(w)} ${r(h)}`
  if (o.kind === 'elbow') return `M0 0H${r(w / 2)}V${r(h)}H${r(w)}`
  return `M0 0L${r(w)} ${r(h)}`
}
function smoothD(pts: number[][], w: number, h: number) {
  const p = pts.map(([x, y]) => [x * w, y * h])
  if (p.length === 1) return `M${r(p[0][0])} ${r(p[0][1])}l0.01 0`
  let d = `M${r(p[0][0])} ${r(p[0][1])}`
  for (let i = 1; i < p.length - 1; i++) d += `Q${r(p[i][0])} ${r(p[i][1])} ${r((p[i][0] + p[i + 1][0]) / 2)} ${r((p[i][1] + p[i + 1][1]) / 2)}`
  return `${d}L${r(p[p.length - 1][0])} ${r(p[p.length - 1][1])}`
}
function textSvg(o: ShapeObj) {
  if (!o.text.trim()) return ''
  const left = o.kind === 'text'
  const lines = wrapText(o.text, Math.max(10, o.w - 12), o.fs)
  const lh = o.fs * 1.25
  const ah = o.kind === 'callout' || o.kind === 'bubble' || o.kind === 'comment' ? o.h * 0.75 : o.h
  const y0 = (ah - lines.length * lh) / 2 + o.fs * 0.95
  const x = left ? 6 : o.w / 2
  const deco = o.deco === 'underline' ? ' text-decoration="underline"' : o.deco === 'strike' ? ' text-decoration="line-through"' : ''
  return `<text font-family="Segoe UI, Arial, sans-serif" font-size="${o.fs}" fill="${safeColor(o.tc, '#111827')}" text-anchor="${left ? 'start' : 'middle'}"${deco}>${lines.map((l, i) => `<tspan x="${r(x)}" y="${r(y0 + i * lh)}">${escapeHtml(l)}</tspan>`).join('')}</text>`
}

function niceMax(v: number) {
  if (v <= 0) return 1
  const p = Math.pow(10, Math.floor(Math.log10(v))), n = v / p
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p
}
function chartSvg(o: ChartObj) {
  const { w, h } = o
  const txt = (s: string, x: number, y: number, anchor = 'middle', size = 11, fill = '#374151', weight = 400) =>
    `<text x="${r(x)}" y="${r(y)}" font-family="Segoe UI, Arial, sans-serif" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" fill="${fill}">${escapeHtml(s)}</text>`
  const bg = `<rect width="${r(w)}" height="${r(h)}" rx="8" fill="${safeColor(o.fill, '#ffffff')}" stroke="${safeColor(o.stroke, '#e5e7eb')}" stroke-width="${o.sw}"/>`
  const title = o.title ? txt(o.title, w / 2, 20, 'middle', 14, '#111827', 700) : ''
  const pie = o.kind === 'pie' || o.kind === 'donut'
  const multi = o.series.length > 1
  const legendH = pie || multi ? 22 : 0
  const top = o.title ? 32 : 12
  let body = ''
  const n = o.labels.length
  if (!n || !o.series.length) return `${bg}${title}${txt('Add data to see the chart', w / 2, h / 2, 'middle', 12, '#6b7280')}`
  if (pie) {
    const vals = o.series[0].values.map((v) => Math.max(0, v)), total = vals.reduce((a, b) => a + b, 0)
    const cx = w / 2, cy = top + (h - top - legendH - 8) / 2, R = Math.max(10, Math.min(w / 2 - 14, (h - top - legendH - 12) / 2))
    if (total > 0) {
      let a0 = -Math.PI / 2
      vals.forEach((v, i) => {
        if (v <= 0) return
        const a1 = a0 + (v / total) * Math.PI * 2, large = a1 - a0 > Math.PI ? 1 : 0, col = CHART_COLORS[i % CHART_COLORS.length]
        if (v === total) body += `<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(R)}" fill="${col}"/>`
        else body += `<path d="M${r(cx)} ${r(cy)}L${r(cx + R * Math.cos(a0))} ${r(cy + R * Math.sin(a0))}A${r(R)} ${r(R)} 0 ${large} 1 ${r(cx + R * Math.cos(a1))} ${r(cy + R * Math.sin(a1))}Z" fill="${col}" stroke="#fff" stroke-width="2"/>`
        const mid = (a0 + a1) / 2
        if (v / total > 0.06) body += txt(`${Math.round((v / total) * 100)}%`, cx + R * (o.kind === 'donut' ? 0.78 : 0.62) * Math.cos(mid), cy + R * (o.kind === 'donut' ? 0.78 : 0.62) * Math.sin(mid) + 4, 'middle', 11, '#fff', 700)
        a0 = a1
      })
      if (o.kind === 'donut') body += `<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(R * 0.52)}" fill="${safeColor(o.fill, '#ffffff')}"/>`
    }
    let lx = 10
    const ly = h - 10
    o.labels.forEach((l, i) => { body += `<rect x="${r(lx)}" y="${ly - 9}" width="10" height="10" rx="2" fill="${CHART_COLORS[i % CHART_COLORS.length]}"/>${txt(l, lx + 14, ly, 'start', 11)}`; lx += 24 + Math.min(l.length, 14) * 6.2 })
    return `${bg}${title}${body}`
  }
  const x0 = o.kind === 'hbar' ? 56 : 42, x1 = w - 14, y0 = top, y1 = h - legendH - 24
  const max = niceMax(Math.max(...o.series.flatMap((s) => s.values), 0))
  const ticks = 4
  const horiz = o.kind === 'hbar'
  for (let i = 0; i <= ticks; i++) {
    const v = (max / ticks) * i
    if (horiz) { const gx = x0 + ((x1 - x0) * i) / ticks; body += `<line x1="${r(gx)}" y1="${y0}" x2="${r(gx)}" y2="${y1}" stroke="#e5e7eb"/>${txt(String(+v.toFixed(2)), gx, y1 + 14)}` }
    else { const gy = y1 - ((y1 - y0) * i) / ticks; body += `<line x1="${x0}" y1="${r(gy)}" x2="${x1}" y2="${r(gy)}" stroke="#e5e7eb"/>${txt(String(+v.toFixed(2)), x0 - 6, gy + 4, 'end')}` }
  }
  const gw = ((horiz ? y1 - y0 : x1 - x0)) / n
  o.labels.forEach((l, i) => { body += horiz ? txt(l, x0 - 6, y0 + gw * i + gw / 2 + 4, 'end') : txt(l, x0 + gw * i + gw / 2, y1 + 14) })
  if (o.kind === 'bar' || horiz) {
    const bw = (gw * 0.7) / o.series.length
    o.series.forEach((s, si) => s.values.forEach((v, i) => {
      const len = (Math.max(0, v) / max) * (horiz ? x1 - x0 : y1 - y0), off = gw * 0.15 + bw * si
      body += horiz ? `<rect x="${x0}" y="${r(y0 + gw * i + off)}" width="${r(len)}" height="${r(bw)}" rx="2" fill="${s.color}"/>` : `<rect x="${r(x0 + gw * i + off)}" y="${r(y1 - len)}" width="${r(bw)}" height="${r(len)}" rx="2" fill="${s.color}"/>`
    }))
  } else {
    o.series.forEach((s) => {
      const pts = s.values.map((v, i) => [x0 + gw * i + gw / 2, y1 - (Math.max(0, v) / max) * (y1 - y0)])
      const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${r(x)} ${r(y)}`).join('')
      if (o.kind === 'area') body += `<path d="${line}L${r(pts[pts.length - 1][0])} ${y1}L${r(pts[0][0])} ${y1}Z" fill="${s.color}" fill-opacity="0.25"/>`
      body += `<path d="${line}" fill="none" stroke="${s.color}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>${pts.map(([x, y]) => `<circle cx="${r(x)}" cy="${r(y)}" r="3.5" fill="#fff" stroke="${s.color}" stroke-width="2"/>`).join('')}`
    })
  }
  body += `<line x1="${x0}" y1="${y1}" x2="${x1}" y2="${y1}" stroke="#9ca3af"/><line x1="${x0}" y1="${y0}" x2="${x0}" y2="${y1}" stroke="#9ca3af"/>`
  if (multi) { let lx = 12; o.series.forEach((s) => { body += `<rect x="${r(lx)}" y="${h - 19}" width="10" height="10" rx="2" fill="${s.color}"/>${txt(s.name, lx + 14, h - 10, 'start')}`; lx += 28 + Math.min(s.name.length, 14) * 6.2 }) }
  return `${bg}${title}${body}`
}

/** SVG markup for one object. `hit` adds data-oid + transparent hit areas for the editor. */
export function objectSvg(o: Obj, hit = false): string {
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2
  const place = `translate(${r(cx)} ${r(cy)}) rotate(${r(o.rot)})`
  const flip = `${place} scale(${o.fx ? -1 : 1} ${o.fy ? -1 : 1}) translate(${r(-o.w / 2)} ${r(-o.h / 2)})`
  const upright = `${place} translate(${r(-o.w / 2)} ${r(-o.h / 2)})`
  const attrs = `${hit ? ` data-oid="${o.id}"` : ''}${o.op < 1 ? ` opacity="${r(o.op)}"` : ''}`
  const stroke = safeColor(o.stroke, '#111827')
  const strokeAttrs = `stroke="${o.sw > 0 ? stroke : 'none'}" stroke-width="${o.sw}" stroke-linejoin="round"${dashAttr(o.dash, o.sw)}`
  if (o.t === 'shape') {
    const fill = safeColor(o.fill, 'none')
    const geo = o.kind === 'text'
      ? `<rect width="${r(o.w)}" height="${r(o.h)}" fill="${hit ? 'transparent' : 'none'}"/>`
      : `<path d="${shapePath(o.kind, o.w, o.h)}" fill="${fill}" ${strokeAttrs}/>`
    return `<g${attrs}><g transform="${flip}">${geo}</g><g transform="${upright}">${textSvg(o)}</g></g>`
  }
  if (o.t === 'line') {
    const col = stroke
    let heads = ''
    const endAng = o.kind === 'straight' ? Math.atan2(o.h, o.w || 0.0001) : 0
    const startAng = o.kind === 'straight' ? Math.atan2(-o.h, -(o.w || 0.0001)) : Math.PI
    if (o.head) heads += arrowHead({ x: o.w, y: o.h }, endAng, o.sw, col)
    if (o.tail) heads += arrowHead({ x: 0, y: 0 }, startAng, o.sw, col)
    const d = linePathD(o)
    return `<g${attrs}><g transform="${flip}">${hit ? `<path d="${d}" fill="none" stroke="transparent" stroke-width="${Math.max(14, o.sw + 10)}"/>` : ''}<path d="${d}" fill="none" ${strokeAttrs} stroke-linecap="${o.dash === 'dotted' ? 'round' : 'butt'}"/>${heads}</g></g>`
  }
  if (o.t === 'path') {
    const cap = o.pen === 'highlighter' ? 'square' : 'round'
    return `<g${attrs}><g transform="${flip}">${hit ? `<path d="${smoothD(o.pts, o.w, o.h)}" fill="none" stroke="transparent" stroke-width="${Math.max(14, o.sw + 8)}"/>` : ''}<path d="${smoothD(o.pts, o.w, o.h)}" fill="none" stroke="${stroke}" stroke-width="${o.sw}" stroke-linecap="${cap}" stroke-linejoin="round"${o.dash !== 'solid' ? dashAttr(o.dash, o.sw) : ''}/></g></g>`
  }
  return `<g${attrs}><g transform="${upright}">${chartSvg(o)}${hit ? `<rect width="${r(o.w)}" height="${r(o.h)}" fill="transparent"/>` : ''}</g></g>`
}

export const DEFAULT_CANVAS = { w: 720, h: 420 }
export function drawingSvg(objs: Obj[], w: number, h: number, bg = 'none', hit = false): string {
  const b = safeColor(bg, 'none')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${r(w)}" height="${r(h)}" viewBox="0 0 ${r(w)} ${r(h)}">${b !== 'none' ? `<rect width="${r(w)}" height="${r(h)}" fill="${b}"/>` : ''}${objs.map((o) => objectSvg(o, hit)).join('')}</svg>`
}
export const svgDataUri = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`

/* ---------------------------------- editing operations ---------------------------------- */
const has = (ids: string[]) => { const s = new Set(ids); return (o: Obj) => s.has(o.id) }

/** Selecting any member of a group selects the whole group. */
export function expandGroups(objs: Obj[], ids: string[]): string[] {
  const groups = new Set(objs.filter((o) => ids.includes(o.id) && o.group).map((o) => o.group))
  return objs.filter((o) => ids.includes(o.id) || (o.group && groups.has(o.group))).map((o) => o.id)
}
/** Apply a patch to the selected objects. Locked objects are left alone. */
export function patchObjs(objs: Obj[], ids: string[], patch: (o: Obj) => Partial<Obj>): Obj[] {
  const sel = has(ids)
  return objs.map((o) => (sel(o) && !o.locked ? ({ ...o, ...patch(o) } as Obj) : o))
}
export const moveObjs = (objs: Obj[], ids: string[], dx: number, dy: number) => patchObjs(objs, ids, (o) => ({ x: o.x + dx, y: o.y + dy }))
export const removeObjs = (objs: Obj[], ids: string[]) => { const sel = has(ids); return objs.filter((o) => !(sel(o) && !o.locked)) }

export function duplicateObjs(objs: Obj[], ids: string[], off = 18): { objs: Obj[]; ids: string[] } {
  const src = objs.filter(has(ids))
  const gmap = new Map<string, string>()
  const copies = src.map((o) => {
    if (o.group && !gmap.has(o.group)) gmap.set(o.group, uid())
    return { ...o, id: uid(), x: o.x + off, y: o.y + off, locked: false, group: o.group ? gmap.get(o.group)! : '' } as Obj
  })
  return { objs: [...objs, ...copies], ids: copies.map((c) => c.id) }
}
export function reorder(objs: Obj[], ids: string[], mode: 'front' | 'back' | 'forward' | 'backward'): Obj[] {
  const sel = has(ids)
  if (mode === 'front') return [...objs.filter((o) => !sel(o)), ...objs.filter(sel)]
  if (mode === 'back') return [...objs.filter(sel), ...objs.filter((o) => !sel(o))]
  const out = [...objs]
  if (mode === 'forward') { for (let i = out.length - 2; i >= 0; i--) if (sel(out[i]) && !sel(out[i + 1])) [out[i], out[i + 1]] = [out[i + 1], out[i]] }
  else { for (let i = 1; i < out.length; i++) if (sel(out[i]) && !sel(out[i - 1])) [out[i], out[i - 1]] = [out[i - 1], out[i]] }
  return out
}
export function groupObjs(objs: Obj[], ids: string[]): Obj[] {
  if (ids.length < 2) return objs
  const g = uid()
  return patchObjs(objs, ids, () => ({ group: g }))
}
export const ungroupObjs = (objs: Obj[], ids: string[]): Obj[] => patchObjs(objs, ids, () => ({ group: '' }))
/** Mirror the selection. With several objects their positions are mirrored about the selection's centre too. */
export function flipObjs(objs: Obj[], ids: string[], axis: 'x' | 'y'): Obj[] {
  const sel = objs.filter((o) => has(ids)(o) && !o.locked)
  const u = unionBox(sel)
  if (!u) return objs
  const many = sel.length > 1
  return patchObjs(objs, sel.map((o) => o.id), (o) => {
    const p: Partial<Obj> = axis === 'x' ? { fx: !o.fx, rot: -o.rot } : { fy: !o.fy, rot: -o.rot }
    if (many) { if (axis === 'x') p.x = 2 * u.x + u.w - o.x - o.w; else p.y = 2 * u.y + u.h - o.y - o.h }
    return p
  })
}
export const setLocked = (objs: Obj[], ids: string[], locked: boolean): Obj[] => { const sel = has(ids); return objs.map((o) => (sel(o) ? { ...o, locked } : o)) }

/** Fresh copies of clipboard objects (new ids, regrouped), shifted by `off`. */
export function pasteObjs(objs: Obj[], clip: Obj[], off: number): { objs: Obj[]; ids: string[] } {
  const gmap = new Map<string, string>()
  const copies = clip.map((o) => {
    if (o.group && !gmap.has(o.group)) gmap.set(o.group, uid())
    return { ...o, id: uid(), x: o.x + off, y: o.y + off, locked: false, group: o.group ? gmap.get(o.group)! : '' } as Obj
  })
  return { objs: [...objs, ...copies], ids: copies.map((c) => c.id) }
}

/* ---------------------------------- diagram templates ---------------------------------- */
/** A ready-made diagram centred on (cx, cy). Connectors are drawn first so the shapes sit on top of them. */
export function diagramObjects(kind: DiagramKind, cx: number, cy: number): Obj[] {
  const g = uid()
  const sh = (k: ShapeKind | TextKind, x: number, y: number, w: number, h: number, text: string, extra: Partial<ShapeObj> = {}) => newShape(k, x - w / 2, y - h / 2, w, h, { text, group: g, ...extra })
  const ln = (a: Pt, b: Pt, extra: Partial<LineObj> = {}) => lineBetween(a, b, { group: g, stroke: '#475569', sw: 2.5, ...extra })
  const P = (x: number, y: number): Pt => ({ x, y })
  switch (kind) {
    case 'flowchart': {
      const y = cy - 170
      return [
        ln(P(cx, y + 25), P(cx, y + 86), { head: true }), ln(P(cx, y + 114), P(cx, y + 176), { head: true }), ln(P(cx, y + 176), P(cx, y + 222), { head: true }), ln(P(cx, y + 267), P(cx, y + 318), { head: true }),
        sh('oval', cx, y + 25, 150, 50, 'Start', { fill: '#bbf7d0', stroke: '#15803d' }),
        sh('rect', cx, y + 114, 170, 56, 'Process step', { fill: '#dbeafe', stroke: '#1d4ed8' }),
        sh('diamond', cx, y + 222, 190, 90, 'Decision?', { fill: '#fef08a', stroke: '#ca8a04' }),
        sh('oval', cx, y + 343, 150, 50, 'End', { fill: '#fecaca', stroke: '#b91c1c' }),
      ]
    }
    case 'mindmap': {
      const nodes: [number, number, string][] = [[-230, -110, 'Idea 1'], [230, -110, 'Idea 2'], [-260, 0, 'Idea 3'], [260, 0, 'Idea 4'], [-230, 110, 'Idea 5'], [230, 110, 'Idea 6']]
      return [
        ...nodes.map(([dx, dy]) => ln(P(cx, cy), P(cx + dx, cy + dy), { stroke: '#0e6245' })),
        sh('oval', cx, cy, 160, 76, 'Main topic', { fill: '#0e6245', stroke: '#064e3b', tc: '#ffffff', fs: 18 }),
        ...nodes.map(([dx, dy, t], i) => sh('oval', cx + dx, cy + dy, 130, 50, t, { fill: i % 2 ? '#fde68a' : '#bbf7d0', stroke: i % 2 ? '#ca8a04' : '#15803d' })),
      ]
    }
    case 'orgchart': {
      const top = P(cx, cy - 140), kids = [P(cx - 220, cy - 10), P(cx, cy - 10), P(cx + 220, cy - 10)], subs = [P(cx - 220, cy + 120), P(cx + 220, cy + 120)]
      return [
        ...kids.map((k) => ln(top, k)), ln(kids[0], subs[0]), ln(kids[2], subs[1]),
        sh('rounded', top.x, top.y, 170, 56, 'CEO', { fill: '#0e6245', stroke: '#064e3b', tc: '#fff' }),
        ...kids.map((k, i) => sh('rounded', k.x, k.y, 150, 50, ['Manager A', 'Manager B', 'Manager C'][i], { fill: '#dbeafe', stroke: '#1d4ed8' })),
        ...subs.map((s, i) => sh('rounded', s.x, s.y, 140, 46, ['Team 1', 'Team 2'][i], { fill: '#fef3c7', stroke: '#d97706' })),
      ]
    }
    case 'process': {
      const cols = ['#bbf7d0', '#a7f3d0', '#fde68a', '#fcd34d']
      return cols.map((f, i) => sh('chevron', cx - 213 + i * 142, cy, 156, 70, `Step ${i + 1}`, { fill: f, stroke: '#0e6245', fs: 17 }))
    }
    case 'timeline': {
      const xs = [-240, -120, 0, 120, 240]
      return [
        ln(P(cx - 300, cy), P(cx + 300, cy), { head: true, sw: 4, stroke: '#0e6245' }),
        ...xs.map((dx, i) => ln(P(cx + dx, cy), P(cx + dx, cy + (i % 2 ? 50 : -50)), { sw: 1.5 })),
        ...xs.map((dx, i) => sh('circle', cx + dx, cy, 18, 18, '', { fill: i % 2 ? '#d4af37' : '#0e6245', stroke: '#fff', sw: 2 })),
        ...xs.map((dx, i) => sh('text', cx + dx, cy + (i % 2 ? 80 : -80), 112, 44, `${2020 + i}\nMilestone`, { fs: 13 })),
      ]
    }
    case 'venn':
      return [
        sh('circle', cx - 62, cy - 42, 210, 210, '', { fill: '#0e6245', op: 0.45, stroke: '#064e3b' }),
        sh('circle', cx + 62, cy - 42, 210, 210, '', { fill: '#d4af37', op: 0.45, stroke: '#a16207' }),
        sh('circle', cx, cy + 62, 210, 210, '', { fill: '#2563eb', op: 0.4, stroke: '#1e3a8a' }),
        sh('text', cx - 112, cy - 76, 80, 34, 'A', { fs: 22 }), sh('text', cx + 112, cy - 76, 80, 34, 'B', { fs: 22 }), sh('text', cx, cy + 112, 80, 34, 'C', { fs: 22 }),
      ]
  }
}
