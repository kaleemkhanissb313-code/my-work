import { Node } from '@tiptap/react'
import { DEFAULT_CANVAS, drawingSvg, parseObjects, safeColor, svgDataUri } from './model'

export type DrawingAlign = 'left' | 'center' | 'right'
export interface DrawingAttrs { objects: string; w: number; h: number; bg: string; align: DrawingAlign; scale: number }

const numAttr = (el: HTMLElement, name: string, d: number, min: number, max: number) => {
  const v = Number(el.getAttribute(name))
  return Number.isFinite(v) && v >= min && v <= max && el.getAttribute(name) !== null ? v : d
}

/**
 * A drawing (shapes, lines, strokes, text boxes, diagrams, charts) stored in the document as an <img> holding an SVG data URI,
 * with the editable object list in `data-objects`. The image is what print/PDF/Word show; the data keeps it editable after reopening.
 */
export const DrawingNode = Node.create({
  name: 'drawing',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      objects: { default: '[]', parseHTML: (el) => el.getAttribute('data-objects') ?? '[]', renderHTML: () => ({}) },
      w: { default: DEFAULT_CANVAS.w, parseHTML: (el) => numAttr(el, 'data-w', DEFAULT_CANVAS.w, 40, 4000), renderHTML: () => ({}) },
      h: { default: DEFAULT_CANVAS.h, parseHTML: (el) => numAttr(el, 'data-h', DEFAULT_CANVAS.h, 40, 4000), renderHTML: () => ({}) },
      bg: { default: 'none', parseHTML: (el) => safeColor(el.getAttribute('data-bg'), 'none'), renderHTML: () => ({}) },
      align: { default: 'left', parseHTML: (el) => (['left', 'center', 'right'].includes(el.getAttribute('data-align') ?? '') ? el.getAttribute('data-align') : 'left'), renderHTML: () => ({}) },
      scale: { default: 1, parseHTML: (el) => numAttr(el, 'data-scale', 1, 0.1, 1), renderHTML: () => ({}) },
    }
  },

  parseHTML() {
    return [{ tag: 'img[data-gx-drawing]', priority: 1000 }]
  },

  renderHTML({ node }) {
    const a = node.attrs as DrawingAttrs
    const objs = parseObjects(a.objects)
    const w = Number(a.w) || DEFAULT_CANVAS.w, h = Number(a.h) || DEFAULT_CANVAS.h
    const bg = safeColor(a.bg, 'none')
    const scale = Number(a.scale) || 1
    const margin = a.align === 'center' ? '0.5rem auto' : a.align === 'right' ? '0.5rem 0 0.5rem auto' : '0.5rem 0'
    return ['img', {
      'data-gx-drawing': '1',
      'data-objects': JSON.stringify(objs),
      'data-w': String(w), 'data-h': String(h), 'data-bg': bg, 'data-align': a.align, 'data-scale': String(scale),
      src: svgDataUri(drawingSvg(objs, w, h, bg)),
      alt: 'Drawing',
      width: String(Math.round(w * scale)),
      style: `display:block;max-width:100%;height:auto;margin:${margin}`,
    }]
  },
})
