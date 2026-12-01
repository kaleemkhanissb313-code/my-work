import { describe, expect, it } from 'vitest'
import {
  diagramObjects, drawingSvg, duplicateObjs, expandGroups, flipObjs, groupObjs, lineBetween, lineEnds, lineFromPoints, moveObjs, newChart, newPath, newShape, objectSvg,
  parseObjects, patchObjs, removeObjs, reorder, setLocked, svgDataUri, ungroupObjs, SHAPE_KINDS, type Obj,
} from './model'

const rect = (id: string, x = 0, y = 0) => ({ ...newShape('rect', x, y, 100, 50), id })
const ids = (o: Obj[]) => o.map((x) => x.id)

describe('parseObjects', () => {
  it('round-trips valid objects', () => {
    const src = [rect('a', 10, 20), lineBetween({ x: 0, y: 0 }, { x: 50, y: 30 }, { head: true }), newChart('bar', 0, 0), newPath('pen', [{ x: 0, y: 0 }, { x: 10, y: 10 }])!]
    const back = parseObjects(JSON.stringify(src))
    expect(back).toHaveLength(4)
    expect(back.map((o) => o.t)).toEqual(['shape', 'line', 'chart', 'path'])
    expect(back[0]).toMatchObject({ x: 10, y: 20, w: 100, h: 50 })
  })
  it('rejects junk and clamps bad values', () => {
    expect(parseObjects('not json')).toEqual([])
    expect(parseObjects({})).toEqual([])
    const [o] = parseObjects([{ t: 'shape', kind: 'evil', x: 1e9, w: -5, op: 7, fill: 'url(javascript:alert(1))', stroke: '#fff"onload="x', sw: 999, text: 'hi' }])
    expect(o.t).toBe('shape')
    expect(o.x).toBe(5000)
    expect(o.w).toBe(0)
    expect(o.op).toBe(1)
    expect(o.fill).toBe('none')
    expect(o.stroke).toBe('#111827')
    expect(o.sw).toBe(40)
    if (o.t === 'shape') expect(o.kind).toBe('rect')
  })
  it('drops unknown types and empty paths', () => {
    expect(parseObjects([{ t: 'script' }, { t: 'path', pts: [] }, null, 5])).toEqual([])
  })
})

describe('rendering', () => {
  it('renders every shape kind to a valid path', () => {
    for (const k of SHAPE_KINDS) {
      const svg = objectSvg(newShape(k, 0, 0, 100, 80))
      expect(svg).toMatch(/<path d="M/)
      expect(svg).not.toContain('NaN')
    }
  })
  it('escapes text so markup cannot be injected', () => {
    const svg = drawingSvg([newShape('text', 0, 0, 200, 40, { text: '<script>alert(1)</script> & "q"' })], 300, 100)
    expect(svg).not.toContain('<script>')
    expect(svg).toContain('&lt;script&gt;')
  })
  it('escapes chart labels and titles', () => {
    const c = newChart('bar', 0, 0)
    c.title = '<img src=x onerror=1>'
    c.labels = ['<b>']
    c.series = [{ name: '</text>', values: [1], color: '#000' }]
    const svg = objectSvg(c)
    expect(svg).not.toContain('<img')
    expect(svg).not.toContain('<b>')
    expect(svg).toContain('&lt;b&gt;')
  })
  it('renders all chart kinds and an empty chart', () => {
    for (const k of ['bar', 'hbar', 'line', 'area', 'pie', 'donut'] as const) expect(objectSvg(newChart(k, 0, 0))).not.toContain('NaN')
    const empty = newChart('bar', 0, 0); empty.labels = []
    expect(objectSvg(empty)).toContain('Add data')
  })
  it('builds an svg data URI and applies a background', () => {
    const svg = drawingSvg([rect('a')], 200, 100, '#ffffff')
    expect(svg).toContain('width="200"')
    expect(svg).toContain('<rect width="200" height="100" fill="#ffffff"/>')
    expect(svgDataUri(svg).startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true)
  })
  it('generates every diagram without NaN and with grouped objects', () => {
    for (const k of ['flowchart', 'mindmap', 'orgchart', 'process', 'timeline', 'venn'] as const) {
      const list = diagramObjects(k, 360, 210)
      expect(list.length).toBeGreaterThan(3)
      expect(new Set(list.map((o) => o.group)).size).toBe(1)
      expect(drawingSvg(list, 720, 420)).not.toContain('NaN')
    }
  })
})

describe('editing operations', () => {
  it('moves and removes, skipping locked objects', () => {
    let o: Obj[] = [rect('a'), rect('b')]
    o = setLocked(o, ['b'], true)
    const moved = moveObjs(o, ['a', 'b'], 10, 5)
    expect(moved.find((x) => x.id === 'a')).toMatchObject({ x: 10, y: 5 })
    expect(moved.find((x) => x.id === 'b')).toMatchObject({ x: 0, y: 0 })
    expect(ids(removeObjs(o, ['a', 'b']))).toEqual(['b'])
    expect(patchObjs(o, ['b'], () => ({ fill: '#000' })).find((x) => x.id === 'b')!.fill).not.toBe('#000')
    expect(setLocked(o, ['b'], false).find((x) => x.id === 'b')!.locked).toBe(false)
  })
  it('reorders forward, backward, front and back', () => {
    const o = [rect('a'), rect('b'), rect('c')]
    expect(ids(reorder(o, ['a'], 'forward'))).toEqual(['b', 'a', 'c'])
    expect(ids(reorder(o, ['c'], 'backward'))).toEqual(['a', 'c', 'b'])
    expect(ids(reorder(o, ['a'], 'front'))).toEqual(['b', 'c', 'a'])
    expect(ids(reorder(o, ['c'], 'back'))).toEqual(['c', 'a', 'b'])
    expect(ids(reorder(o, ['c'], 'forward'))).toEqual(['a', 'b', 'c'])
  })
  it('groups, expands and ungroups', () => {
    let o: Obj[] = [rect('a'), rect('b'), rect('c')]
    o = groupObjs(o, ['a', 'b'])
    expect(o[0].group).toBeTruthy()
    expect(o[0].group).toBe(o[1].group)
    expect(o[2].group).toBe('')
    expect(expandGroups(o, ['a']).sort()).toEqual(['a', 'b'])
    expect(groupObjs(o, ['c'])).toEqual(o) // a single object is not grouped
    o = ungroupObjs(o, ['a', 'b'])
    expect(o.every((x) => x.group === '')).toBe(true)
  })
  it('duplicates with new ids and remapped groups, unlocked', () => {
    let o: Obj[] = groupObjs([rect('a'), rect('b')], ['a', 'b'])
    o = setLocked(o, ['a'], true)
    const r = duplicateObjs(o, ['a', 'b'])
    expect(r.objs).toHaveLength(4)
    expect(new Set(ids(r.objs)).size).toBe(4)
    const copies = r.objs.filter((x) => r.ids.includes(x.id))
    expect(copies[0].group).not.toBe(o[0].group)
    expect(copies[0].group).toBe(copies[1].group)
    expect(copies.every((c) => !c.locked)).toBe(true)
    expect(copies[0]).toMatchObject({ x: 18, y: 18 })
  })
  it('flips single and multiple objects', () => {
    const one = flipObjs([rect('a')], ['a'], 'x')
    expect(one[0].fx).toBe(true)
    const two = flipObjs([rect('a', 0, 0), rect('b', 200, 0)], ['a', 'b'], 'x')
    expect(two.find((o) => o.id === 'a')!.x).toBe(200) // mirrored about the selection centre (width 300)
    expect(two.find((o) => o.id === 'b')!.x).toBe(0)
  })
})

describe('lines', () => {
  it('lineBetween and lineEnds agree for every direction', () => {
    for (const [a, b] of [[{ x: 0, y: 0 }, { x: 40, y: 30 }], [{ x: 40, y: 30 }, { x: 0, y: 0 }], [{ x: 0, y: 30 }, { x: 40, y: 0 }], [{ x: 40, y: 0 }, { x: 0, y: 30 }]]) {
      const [p, q] = lineEnds(lineBetween(a, b))
      expect(p.x).toBeCloseTo(a.x); expect(p.y).toBeCloseTo(a.y); expect(q.x).toBeCloseTo(b.x); expect(q.y).toBeCloseTo(b.y)
    }
  })
  it('lineFromPoints replaces the endpoints', () => {
    const l = lineBetween({ x: 0, y: 0 }, { x: 10, y: 10 })
    const m = lineFromPoints({ ...l, rot: 30 }, { x: 5, y: 5 }, { x: 100, y: 20 })
    const [p, q] = lineEnds(m)
    expect(m.rot).toBe(0)
    expect(p.x).toBeCloseTo(5); expect(q.x).toBeCloseTo(100); expect(q.y).toBeCloseTo(20)
  })
  it('draws arrowheads only where asked', () => {
    const plain = objectSvg(lineBetween({ x: 0, y: 0 }, { x: 50, y: 0 }))
    const arrows = objectSvg(lineBetween({ x: 0, y: 0 }, { x: 50, y: 0 }, { head: true, tail: true }))
    expect((plain.match(/<path/g) ?? []).length).toBe(1)
    expect((arrows.match(/<path/g) ?? []).length).toBe(3)
  })
})

describe('freehand paths', () => {
  it('normalises points into the box', () => {
    const p = newPath('pen', [{ x: 10, y: 20 }, { x: 30, y: 60 }, { x: 50, y: 20 }])!
    expect(p).toMatchObject({ x: 10, y: 20, w: 40, h: 40 })
    expect(p.pts[1]).toEqual([0.5, 1])
    expect(newPath('pen', [])).toBeNull()
  })
})
