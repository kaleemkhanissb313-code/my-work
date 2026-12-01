import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  BringToFront, Check, ChevronDown, ChevronUp, ClipboardCopy, ClipboardPaste, Copy, FlipHorizontal, FlipVertical, Group, Lock, MousePointer2, Plus, Redo2, SendToBack,
  Trash2, Undo2, Ungroup, Unlock, X,
} from 'lucide-react'
import { confirm, toast } from '@/components/feedback'
import { Button, IconButton } from '@/components/ui'
import { cn } from '@/lib/cn'
import { CATALOG, type Cat, type Initial, type Tool } from './catalog'
import * as M from './model'
import type { ChartObj, LineObj, Obj, PenTool, Pt, Rect } from './model'

export interface DrawingValue { objects: Obj[]; w: number; h: number; bg: string }
interface Props { initial: Initial; value: DrawingValue | null; onCancel: () => void; onDone: (v: DrawingValue) => void }

/* Clipboard shared between drawings in this browser session. */
let clipboard: Obj[] = []
try { clipboard = M.parseObjects(sessionStorage.getItem('gx-draw-clip')) } catch { /* private mode */ }
const setClipboard = (o: Obj[]) => { clipboard = o; try { sessionStorage.setItem('gx-draw-clip', JSON.stringify(o)) } catch { /* ignore */ } }

type Drag =
  | { k: 'move'; start: Pt; orig: Obj[]; ids: string[]; moved: boolean }
  | { k: 'resize'; handle: string; id: string; orig: Obj[]; keep: boolean; moved: boolean }
  | { k: 'rotate'; id: string; orig: Obj[]; moved: boolean }
  | { k: 'end'; which: 0 | 1; id: string; orig: Obj[]; moved: boolean }
  | { k: 'create'; start: Pt; tool: Tool }
  | { k: 'pen'; pen: PenTool; pts: Pt[] }
  | { k: 'marquee'; start: Pt; add: boolean; base: string[] }
  | { k: 'erase'; orig: Obj[]; erased: boolean }

const toHex = (c: string) => {
  if (/^#[0-9a-f]{6}/i.test(c)) return c.slice(0, 7)
  if (/^#[0-9a-f]{3}$/i.test(c)) return `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}`
  return '#000000'
}
const rectsHit = (a: Rect, b: Rect) => a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y
const DEFAULT_SIZE = { w: 150, h: 100 }

function resizeObj(o: Obj, handle: string, p: Pt, keepRatio: boolean): Obj {
  const hx = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0
  const hy = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2, th = (o.rot * Math.PI) / 180, cos = Math.cos(th), sin = Math.sin(th)
  const dx = p.x - cx, dy = p.y - cy
  const lx = dx * cos + dy * sin, ly = -dx * sin + dy * cos
  const ax = -hx * (o.w / 2), ay = -hy * (o.h / 2)
  let nw = hx ? Math.max(o.w === 0 ? 0 : 8, hx * (lx - ax)) : o.w
  let nh = hy ? Math.max(o.h === 0 ? 0 : 8, hy * (ly - ay)) : o.h
  if (keepRatio && hx && hy && o.w > 0 && o.h > 0) { const k = Math.max(nw / o.w, nh / o.h); nw = o.w * k; nh = o.h * k }
  const lcx = hx ? ax + (hx * nw) / 2 : 0, lcy = hy ? ay + (hy * nh) / 2 : 0
  const ncx = cx + lcx * cos - lcy * sin, ncy = cy + lcx * sin + lcy * cos
  return { ...o, w: nw, h: nh, x: ncx - nw / 2, y: ncy - nh / 2 }
}

export function DrawEditor({ initial, value, onCancel, onDone }: Props) {
  const [objs, setObjs] = useState<Obj[]>(value?.objects ?? [])
  const [past, setPast] = useState<Obj[][]>([])
  const [future, setFuture] = useState<Obj[][]>([])
  const [sel, setSel] = useState<string[]>([])
  const [size, setSize] = useState({ w: value?.w ?? M.DEFAULT_CANVAS.w, h: value?.h ?? M.DEFAULT_CANVAS.h })
  const [bg, setBg] = useState(value?.bg ?? 'none')
  const [tool, setTool] = useState<Tool>(initial.tool ?? { k: 'select' })
  const [cat, setCat] = useState<Cat>(initial.cat)
  const [ghost, setGhost] = useState<Obj | null>(null)
  const [penPts, setPenPts] = useState<Pt[] | null>(null)
  const [marquee, setMarquee] = useState<Rect | null>(null)
  const objsRef = useRef(objs); objsRef.current = objs
  const drag = useRef<Drag | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const lastEdit = useRef({ key: '', at: 0 })
  const pasteN = useRef(0)
  const penRef = useRef<{ pen: PenTool }>({ pen: 'pen' })

  const live = (next: Obj[]) => { objsRef.current = next; setObjs(next) }
  const pushHistory = (orig: Obj[]) => { setPast((p) => [...p.slice(-99), orig]); setFuture([]) }
  const commit = (next: Obj[], nextSel?: string[]) => { pushHistory(objsRef.current); live(next); if (nextSel) setSel(nextSel); lastEdit.current = { key: '', at: 0 } }
  /** Like commit, but consecutive edits of the same control (slider drags, typing) share one undo step. */
  const commitStyle = (key: string, next: Obj[]) => {
    const now = Date.now()
    if (lastEdit.current.key === key && now - lastEdit.current.at < 1200) live(next)
    else { pushHistory(objsRef.current); live(next) }
    lastEdit.current = { key, at: now }
  }
  const undo = () => { if (!past.length) return; const prev = past[past.length - 1]; setPast(past.slice(0, -1)); setFuture((f) => [objsRef.current, ...f]); live(prev); setSel((s) => s.filter((id) => prev.some((o) => o.id === id))) }
  const redo = () => { if (!future.length) return; const nx = future[0]; setFuture(future.slice(1)); setPast((p) => [...p, objsRef.current]); live(nx); setSel((s) => s.filter((id) => nx.some((o) => o.id === id))) }

  const selObjs = useMemo(() => objs.filter((o) => sel.includes(o.id)), [objs, sel])
  const first = selObjs[0]
  const one = selObjs.length === 1 ? first : null
  const allLocked = selObjs.length > 0 && selObjs.every((o) => o.locked)

  const toPt = (e: { clientX: number; clientY: number }): Pt => {
    const svg = svgRef.current!
    const m = svg.getScreenCTM()
    if (!m) return { x: 0, y: 0 }
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse())
    return { x: p.x, y: p.y }
  }

  /* ---------- adding templates ---------- */
  const addTemplate = (add: NonNullable<Initial['add']>) => {
    const cx = size.w / 2, cy = size.h / 2
    const list: Obj[] = add.type === 'diagram' ? M.diagramObjects(add.kind, cx, cy) : (() => { const c = M.newChart(add.kind, 0, 0); c.x = cx - c.w / 2; c.y = cy - c.h / 2; return [c] })()
    const u = M.unionBox(list)
    if (u) setSize((s) => ({ w: Math.min(1600, Math.max(s.w, Math.ceil(u.x + u.w + 24))), h: Math.min(2400, Math.max(s.h, Math.ceil(u.y + u.h + 24))) }))
    commit([...objsRef.current, ...list], list.map((o) => o.id))
    setTool({ k: 'select' }); setCat('select')
  }
  const didInit = useRef(false)
  useEffect(() => {
    if (didInit.current) return
    didInit.current = true
    if (initial.add) addTemplate(initial.add)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* ---------- creation ---------- */
  const buildCreate = (t: Tool, a: Pt, b: Pt, shift: boolean): Obj | null => {
    if (t.k === 'shape') {
      let w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y), x = Math.min(a.x, b.x), y = Math.min(a.y, b.y)
      if (['square', 'circle', 'label'].includes(t.kind) || shift) { const s = Math.max(w, h); w = h = s; x = b.x < a.x ? a.x - s : a.x; y = b.y < a.y ? a.y - s : a.y }
      return M.newShape(t.kind, x, y, w, h, t.deco ? { deco: t.deco } : {})
    }
    if (t.k === 'line') {
      let e = { ...b }
      if (t.axis === 'h') e.y = a.y
      else if (t.axis === 'v') e.x = a.x
      else if (shift) { const ang = Math.round(Math.atan2(b.y - a.y, b.x - a.x) / (Math.PI / 4)) * (Math.PI / 4), len = Math.hypot(b.x - a.x, b.y - a.y); e = { x: a.x + len * Math.cos(ang), y: a.y + len * Math.sin(ang) } }
      return M.lineBetween(a, e, { kind: t.kind, head: t.head, tail: t.tail, dash: t.dash })
    }
    return null
  }
  const finalizeCreate = (g: Obj, start: Pt, t: Tool): Obj => {
    if (g.t === 'shape' && g.w < 6 && g.h < 6) {
      const td = (M.TEXT_KINDS as string[]).includes(g.kind) ? M.TEXT_DEFAULTS[g.kind as M.TextKind] : null
      const w = td?.w ?? (['square', 'circle'].includes(g.kind) ? 110 : DEFAULT_SIZE.w), h = td?.h ?? (['square', 'circle'].includes(g.kind) ? 110 : DEFAULT_SIZE.h)
      g = { ...g, x: start.x - w / 2, y: start.y - h / 2, w, h }
    }
    if (g.t === 'shape' && g.kind === 'label') g = { ...g, text: String(objsRef.current.filter((o) => o.t === 'shape' && o.kind === 'label').length + 1) }
    if (g.t === 'line' && g.w < 6 && g.h < 6) {
      const vertical = t.k === 'line' && t.axis === 'v'
      g = M.lineBetween(start, vertical ? { x: start.x, y: start.y + 140 } : { x: start.x + 140, y: start.y }, { kind: g.kind, head: g.head, tail: g.tail, dash: g.dash })
    }
    return g
  }

  /* ---------- pointer handling ---------- */
  const eraseAt = (cx: number, cy: number) => {
    const d = drag.current
    if (!d || d.k !== 'erase') return
    const ids = new Set<string>()
    for (const el of document.elementsFromPoint(cx, cy)) { const id = el.closest('[data-oid]')?.getAttribute('data-oid'); if (id) ids.add(id) }
    const next = objsRef.current.filter((o) => !(ids.has(o.id) && o.t === 'path' && !o.locked))
    if (next.length !== objsRef.current.length) { d.erased = true; live(next); setSel([]) }
  }

  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    const p = toPt(e)
    const target = e.target as Element
    const handle = target.closest('[data-handle]')?.getAttribute('data-handle')
    const oid = target.closest('[data-oid]')?.getAttribute('data-oid')
    svgRef.current!.setPointerCapture(e.pointerId)
    const cur = objsRef.current
    if (tool.k === 'select') {
      if (handle && one) {
        if (handle === 'rot') drag.current = { k: 'rotate', id: one.id, orig: cur, moved: false }
        else if (handle === 'p1' || handle === 'p2') drag.current = { k: 'end', which: handle === 'p1' ? 0 : 1, id: one.id, orig: cur, moved: false }
        else drag.current = { k: 'resize', handle, id: one.id, orig: cur, keep: e.shiftKey, moved: false }
        return
      }
      if (oid) {
        let ids = sel
        if (e.shiftKey) { const grp = M.expandGroups(cur, [oid]); ids = grp.every((g) => sel.includes(g)) ? sel.filter((s) => !grp.includes(s)) : [...new Set([...sel, ...grp])] }
        else if (!sel.includes(oid)) ids = M.expandGroups(cur, [oid])
        setSel(ids)
        if (ids.includes(oid)) drag.current = { k: 'move', start: p, orig: cur, ids, moved: false }
        return
      }
      drag.current = { k: 'marquee', start: p, add: e.shiftKey, base: e.shiftKey ? sel : [] }
      if (!e.shiftKey) setSel([])
      return
    }
    if (tool.k === 'eraser') { drag.current = { k: 'erase', orig: cur, erased: false }; eraseAt(e.clientX, e.clientY); return }
    if (tool.k === 'pen') { penRef.current = { pen: tool.pen }; drag.current = { k: 'pen', pen: tool.pen, pts: [p] }; setPenPts([p]); setSel([]); return }
    drag.current = { k: 'create', start: p, tool }
    setSel([])
  }

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current
    if (!d) return
    const p = toPt(e)
    if (d.k === 'move') {
      const dx = p.x - d.start.x, dy = p.y - d.start.y
      if (!d.moved && Math.hypot(dx, dy) < 2) return
      d.moved = true
      live(M.moveObjs(d.orig, d.ids, dx, dy))
    } else if (d.k === 'resize') {
      const o = d.orig.find((x) => x.id === d.id)
      if (!o || o.locked) return
      d.moved = true
      live(d.orig.map((x) => (x.id === d.id ? resizeObj(o, d.handle, p, d.keep || e.shiftKey) : x)))
    } else if (d.k === 'rotate') {
      const o = d.orig.find((x) => x.id === d.id)
      if (!o || o.locked) return
      d.moved = true
      let a = (Math.atan2(p.y - (o.y + o.h / 2), p.x - (o.x + o.w / 2)) * 180) / Math.PI + 90
      if (e.shiftKey) a = Math.round(a / 15) * 15
      live(d.orig.map((x) => (x.id === d.id ? { ...x, rot: Math.round(a * 10) / 10 } : x)))
    } else if (d.k === 'end') {
      const o = d.orig.find((x) => x.id === d.id)
      if (!o || o.t !== 'line' || o.locked) return
      d.moved = true
      const [a, b] = M.lineEnds(o)
      live(d.orig.map((x) => (x.id === d.id ? M.lineFromPoints(o, d.which === 0 ? p : a, d.which === 1 ? p : b) : x)))
    } else if (d.k === 'create') {
      setGhost(buildCreate(d.tool, d.start, p, e.shiftKey))
    } else if (d.k === 'pen') {
      const last = d.pts[d.pts.length - 1]
      if (Math.hypot(p.x - last.x, p.y - last.y) > 1.5) { d.pts.push(p); setPenPts([...d.pts]) }
    } else if (d.k === 'marquee') {
      setMarquee({ x: Math.min(d.start.x, p.x), y: Math.min(d.start.y, p.y), w: Math.abs(p.x - d.start.x), h: Math.abs(p.y - d.start.y) })
    } else if (d.k === 'erase') eraseAt(e.clientX, e.clientY)
  }

  const onUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current
    drag.current = null
    if (!d) return
    try { svgRef.current?.releasePointerCapture(e.pointerId) } catch { /* already released */ }
    if (d.k === 'move' || d.k === 'resize' || d.k === 'rotate' || d.k === 'end') { if (d.moved) pushHistory(d.orig) }
    else if (d.k === 'erase') { if (d.erased) pushHistory(d.orig) }
    else if (d.k === 'create') {
      const g = ghost ?? buildCreate(d.tool, d.start, d.start, false)
      setGhost(null)
      if (g) {
        const fin = finalizeCreate(g, d.start, d.tool)
        commit([...objsRef.current, fin], [fin.id])
        setTool({ k: 'select' }); setCat('select')
        if (fin.t === 'shape' && (M.TEXT_KINDS as string[]).includes(fin.kind)) setTimeout(() => document.getElementById('draw-text')?.focus(), 60)
      }
    } else if (d.k === 'pen') {
      setPenPts(null)
      const o = M.newPath(d.pen, d.pts)
      if (o) commit([...objsRef.current, o], [])
    } else if (d.k === 'marquee') {
      const box = marquee
      setMarquee(null)
      if (box && (box.w > 3 || box.h > 3)) {
        const hit = objsRef.current.filter((o) => rectsHit(M.bbox(o), box)).map((o) => o.id)
        setSel(M.expandGroups(objsRef.current, [...new Set([...d.base, ...hit])]))
      }
    }
  }

  const onDouble = (e: React.MouseEvent) => {
    const oid = (e.target as Element).closest('[data-oid]')?.getAttribute('data-oid')
    if (!oid || tool.k !== 'select') return
    setSel([oid])
    const o = objsRef.current.find((x) => x.id === oid)
    if (o?.t === 'shape') setTimeout(() => document.getElementById('draw-text')?.focus(), 60)
  }

  /* ---------- actions on the selection ---------- */
  const A = {
    duplicate: () => { if (!sel.length) return; const r = M.duplicateObjs(objs, sel); commit(r.objs, r.ids) },
    remove: () => { if (!sel.length) return; const n = M.removeObjs(objs, sel); if (n.length === objs.length) return toast('Unlock the object to delete it', 'warn'); commit(n, []) },
    copy: () => { if (!sel.length) return; setClipboard(objs.filter((o) => sel.includes(o.id))); pasteN.current = 0; toast('Copied', 'info') },
    paste: () => { if (!clipboard.length) return; pasteN.current++; const r = M.pasteObjs(objs, clipboard, 18 * pasteN.current); commit(r.objs, r.ids) },
    flip: (axis: 'x' | 'y') => commit(M.flipObjs(objs, sel, axis)),
    order: (m: 'front' | 'back' | 'forward' | 'backward') => commit(M.reorder(objs, sel, m)),
    group: () => { if (sel.length > 1) commit(M.groupObjs(objs, sel)) },
    ungroup: () => commit(M.ungroupObjs(objs, sel)),
    lock: (v: boolean) => commit(M.setLocked(objs, sel, v)),
  }
  const style = (key: string, fn: (o: Obj) => Partial<Obj>) => commitStyle(key, M.patchObjs(objs, sel, fn))

  // Keyboard shortcuts (latest closure kept in a ref so one listener is enough).
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined)
  keyRef.current = (e) => {
    const t = e.target as HTMLElement
    if (t.closest('input,textarea,select,[contenteditable="true"]')) return
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase()
    if (k === 'escape') { if (tool.k !== 'select') { setTool({ k: 'select' }); setCat('select') } else setSel([]); return }
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo() }
    else if (mod && k === 'y') { e.preventDefault(); redo() }
    else if (mod && k === 'c') { e.preventDefault(); A.copy() }
    else if (mod && k === 'v') { e.preventDefault(); A.paste() }
    else if (mod && k === 'd') { e.preventDefault(); A.duplicate() }
    else if (mod && k === 'a') { e.preventDefault(); setSel(objs.map((o) => o.id)) }
    else if (mod && k === 'g') { e.preventDefault(); if (e.shiftKey) A.ungroup(); else A.group() }
    else if (k === 'delete' || k === 'backspace') { e.preventDefault(); A.remove() }
    else if (k.startsWith('arrow') && sel.length) {
      e.preventDefault()
      const s = e.shiftKey ? 10 : 1
      commitStyle('nudge', M.moveObjs(objs, sel, k === 'arrowleft' ? -s : k === 'arrowright' ? s : 0, k === 'arrowup' ? -s : k === 'arrowdown' ? s : 0))
    }
  }
  useEffect(() => { const h = (e: KeyboardEvent) => keyRef.current(e); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h) }, [])

  const cancel = async () => {
    if (past.length && !(await confirm({ title: 'Discard drawing changes?', body: 'Your edits to this drawing have not been added to the document.', danger: true, confirmLabel: 'Discard' }))) return
    onCancel()
  }
  const done = () => { if (!objs.length) { toast('Draw something first, or cancel.', 'warn'); return } onDone({ objects: objs, w: size.w, h: size.h, bg }) }

  /* ---------- tool palette ---------- */
  const category = CATALOG.find((c) => c.id === cat)
  const toolKey = JSON.stringify(tool)
  const tabs: { id: Cat; label: string; icon: ReactNode }[] = [
    { id: 'select', label: 'Select', icon: <MousePointer2 className="h-4 w-4" aria-hidden /> },
    ...CATALOG.map((c) => ({ id: c.id as Cat, label: c.label, icon: <c.icon className="h-4 w-4" aria-hidden /> })),
  ]

  /* ---------- overlay geometry ---------- */
  const k = svgRef.current ? svgRef.current.getBoundingClientRect().width / size.w || 1 : 1
  const hs = 11 / k
  const handleDefs: [string, number, number][] = [['nw', -1, -1], ['n', 0, -1], ['ne', 1, -1], ['e', 1, 0], ['se', 1, 1], ['s', 0, 1], ['sw', -1, 1], ['w', -1, 0]]
  const cursors: Record<string, string> = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' }

  return (
    <div role="dialog" aria-modal="true" aria-label="Shapes and drawing editor" className="fixed inset-0 z-[60] flex flex-col bg-bg">
      <header className="flex flex-wrap items-center gap-1 border-b border-line bg-surface px-2 py-1.5">
        <h2 className="me-auto px-1 text-sm font-bold">Shapes &amp; drawing</h2>
        <IconButton icon={Undo2} label="Undo (Ctrl+Z)" disabled={!past.length} onClick={undo} />
        <IconButton icon={Redo2} label="Redo (Ctrl+Y)" disabled={!future.length} onClick={redo} />
        <Button size="sm" icon={X} onClick={() => void cancel()}>Cancel</Button>
        <Button size="sm" variant="primary" icon={Check} onClick={done}>{value ? 'Save changes' : 'Insert into document'}</Button>
      </header>

      <div className="border-b border-line bg-surface">
        <div role="tablist" aria-label="Tool categories" className="flex gap-1 overflow-x-auto px-2 pt-1.5" style={{ scrollbarWidth: 'thin' }}>
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={cat === t.id}
              className={cn('flex shrink-0 items-center gap-1.5 rounded-t-lg px-3 py-1.5 text-xs font-semibold', cat === t.id ? 'bg-raised text-accent' : 'text-muted hover:bg-raised/60')}
              onClick={() => { setCat(t.id); if (t.id === 'select') setTool({ k: 'select' }) }}>{t.icon}{t.label}</button>
          ))}
        </div>
        <div className="flex gap-1 overflow-x-auto bg-raised px-2 py-1.5" style={{ scrollbarWidth: 'thin' }} role="group" aria-label="Tools">
          {cat === 'select' && <p className="px-2 py-1.5 text-xs text-muted">Click an object to select it. Drag to move, use the handles to resize or rotate, Shift+click for several. Pick a category to draw.</p>}
          {category?.items.map((it) => {
            const active = it.initial.tool && JSON.stringify(it.initial.tool) === toolKey
            return (
              <button key={it.id} type="button" title={it.label} aria-label={it.label} aria-pressed={!!active}
                className={cn('flex h-14 w-16 shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl border px-1 text-[10px] leading-tight', active ? 'border-accent bg-accent/10 text-accent' : 'border-transparent bg-surface hover:border-line')}
                onClick={() => { if (it.initial.add) addTemplate(it.initial.add); else if (it.initial.tool) { setTool(it.initial.tool); if (it.initial.cat !== cat) setCat(it.initial.cat); setSel([]) } }}>
                {it.shape ? <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden><path d={M.shapePath(it.shape, 20, 20)} transform="translate(2 2)" fill="currentColor" fillOpacity=".18" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg>
                  : it.icon && <it.icon className="h-5 w-5" aria-hidden />}
                <span className="line-clamp-1 w-full text-center">{it.label}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="min-h-0 flex-1 overflow-auto bg-raised p-2 sm:p-4">
          <svg ref={svgRef} viewBox={`0 0 ${size.w} ${size.h}`} role="img" aria-label="Drawing canvas"
            className={cn('mx-auto block max-w-full select-none bg-white shadow-lg', tool.k === 'select' ? 'cursor-default' : 'cursor-crosshair')}
            style={{ width: size.w, aspectRatio: `${size.w} / ${size.h}`, touchAction: 'none', background: bg === 'none' ? undefined : bg }}
            onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onDoubleClick={onDouble}>
            <g dangerouslySetInnerHTML={{ __html: objs.map((o) => M.objectSvg(o, true)).join('') }} />
            {ghost && <g opacity=".7" pointerEvents="none" dangerouslySetInnerHTML={{ __html: M.objectSvg(ghost) }} />}
            {penPts && (() => { const st = M.PEN_STYLES[penRef.current.pen]; return <path pointerEvents="none" d={`M${penPts.map((p) => `${p.x} ${p.y}`).join('L')}`} fill="none" stroke={st.stroke} strokeWidth={st.sw} opacity={st.op} strokeLinecap="round" strokeLinejoin="round" /> })()}
            {marquee && <rect pointerEvents="none" {...marquee} fill="rgb(37 99 235 / .12)" stroke="#2563eb" strokeDasharray="4 3" strokeWidth={1 / k} />}
            {tool.k === 'select' && selObjs.map((o) => (
              <g key={o.id} pointerEvents="none" transform={`translate(${o.x + o.w / 2} ${o.y + o.h / 2}) rotate(${o.rot})`}>
                <rect x={-o.w / 2} y={-o.h / 2} width={o.w} height={o.h} fill="none" stroke={o.locked ? '#dc2626' : '#2563eb'} strokeWidth={1.5 / k} strokeDasharray={`${5 / k} ${3 / k}`} />
              </g>
            ))}
            {tool.k === 'select' && one && !one.locked && selObjs.length === 1 && (one.t === 'line' ? (() => {
              const [a, b] = M.lineEnds(one as LineObj)
              return [a, b].map((pt, i) => <circle key={i} data-handle={i ? 'p2' : 'p1'} cx={pt.x} cy={pt.y} r={hs * 0.6} fill="#fff" stroke="#2563eb" strokeWidth={2 / k} style={{ cursor: 'move' }} />)
            })() : (
              <g transform={`translate(${one.x + one.w / 2} ${one.y + one.h / 2}) rotate(${one.rot})`}>
                <line x1={0} y1={-one.h / 2} x2={0} y2={-one.h / 2 - 26 / k} stroke="#2563eb" strokeWidth={1.5 / k} pointerEvents="none" />
                <circle data-handle="rot" cx={0} cy={-one.h / 2 - 26 / k} r={hs * 0.6} fill="#2563eb" stroke="#fff" strokeWidth={1.5 / k} style={{ cursor: 'grab' }} />
                {handleDefs.map(([h, hx, hy]) => <rect key={h} data-handle={h} x={(hx * one.w) / 2 - hs / 2} y={(hy * one.h) / 2 - hs / 2} width={hs} height={hs} rx={hs * 0.2} fill="#fff" stroke="#2563eb" strokeWidth={2 / k} style={{ cursor: cursors[h] }} />)}
              </g>
            ))}
          </svg>
          <p className="mx-auto mt-2 max-w-full text-center text-xs text-muted" style={{ width: size.w }}>{objs.length} object{objs.length === 1 ? '' : 's'} · canvas {Math.round(size.w)} × {Math.round(size.h)} · {bg === 'none' ? 'transparent background' : 'solid background'}</p>
        </div>

        <aside aria-label="Object properties" className="max-h-[42vh] shrink-0 overflow-y-auto border-t border-line bg-surface p-3 lg:max-h-none lg:w-80 lg:border-s lg:border-t-0">
          <div className="mb-3 flex flex-wrap gap-0.5" role="toolbar" aria-label="Object actions">
            <IconButton icon={Copy} label="Duplicate (Ctrl+D)" disabled={!sel.length} onClick={A.duplicate} />
            <IconButton icon={ClipboardCopy} label="Copy (Ctrl+C)" disabled={!sel.length} onClick={A.copy} />
            <IconButton icon={ClipboardPaste} label="Paste (Ctrl+V)" onClick={A.paste} />
            <IconButton icon={Trash2} label="Delete (Del)" disabled={!sel.length || allLocked} onClick={A.remove} className="text-danger" />
            <IconButton icon={FlipHorizontal} label="Flip horizontally" disabled={!sel.length} onClick={() => A.flip('x')} />
            <IconButton icon={FlipVertical} label="Flip vertically" disabled={!sel.length} onClick={() => A.flip('y')} />
            <IconButton icon={ChevronUp} label="Bring forward" disabled={!sel.length} onClick={() => A.order('forward')} />
            <IconButton icon={ChevronDown} label="Send backward" disabled={!sel.length} onClick={() => A.order('backward')} />
            <IconButton icon={BringToFront} label="Bring to front" disabled={!sel.length} onClick={() => A.order('front')} />
            <IconButton icon={SendToBack} label="Send to back" disabled={!sel.length} onClick={() => A.order('back')} />
            <IconButton icon={Group} label="Group (Ctrl+G)" disabled={sel.length < 2} onClick={A.group} />
            <IconButton icon={Ungroup} label="Ungroup (Ctrl+Shift+G)" disabled={!selObjs.some((o) => o.group)} onClick={A.ungroup} />
            <IconButton icon={allLocked ? Unlock : Lock} label={allLocked ? 'Unlock' : 'Lock'} disabled={!sel.length} onClick={() => A.lock(!allLocked)} active={allLocked} />
          </div>

          {!first ? (
            <section aria-label="Canvas settings" className="space-y-3 text-sm">
              <h3 className="text-xs font-bold uppercase tracking-wide text-muted">Canvas</h3>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs text-muted">Width<input type="number" min={160} max={1600} value={size.w} onChange={(e) => setSize((s) => ({ ...s, w: Math.min(1600, Math.max(160, Number(e.target.value) || s.w)) }))} className="input mt-0.5 w-full" /></label>
                <label className="text-xs text-muted">Height<input type="number" min={120} max={2400} value={size.h} onChange={(e) => setSize((s) => ({ ...s, h: Math.min(2400, Math.max(120, Number(e.target.value) || s.h)) }))} className="input mt-0.5 w-full" /></label>
              </div>
              <ColorField label="Background" value={bg} none onChange={setBg} />
              <p className="text-xs text-muted">Select an object to change its colours, line, text, order and more. Use the Insert menu or the tabs above to add shapes, lines, drawings, text, diagrams and charts.</p>
            </section>
          ) : (
            <section aria-label="Format" className="space-y-3 text-sm">
              <h3 className="text-xs font-bold uppercase tracking-wide text-muted">{selObjs.length > 1 ? `${selObjs.length} objects` : first.t === 'shape' ? 'Shape' : first.t === 'line' ? 'Line' : first.t === 'path' ? 'Drawing' : 'Chart'}{allLocked && ' · locked'}</h3>
              {first.t !== 'path' && first.t !== 'line' && !(first.t === 'shape' && first.kind === 'text') && <ColorField label="Fill" value={first.fill} none onChange={(v) => style('fill', () => ({ fill: v }))} />}
              <ColorField label={first.t === 'path' ? 'Colour' : 'Border'} value={first.stroke} none={first.t === 'shape'} onChange={(v) => style('stroke', () => ({ stroke: v }))} />
              <Range label="Thickness" value={first.sw} min={0} max={24} step={0.5} suffix="px" onChange={(v) => style('sw', () => ({ sw: v }))} />
              <Range label="Transparency" value={Math.round((1 - first.op) * 100)} min={0} max={95} step={5} suffix="%" onChange={(v) => style('op', () => ({ op: 1 - v / 100 }))} />
              <label className="flex items-center gap-2 text-xs text-muted"><span className="w-20">Line style</span>
                <select aria-label="Line style" className="input h-8 flex-1" value={first.dash} onChange={(e) => style('dash', () => ({ dash: e.target.value as M.Dash }))}><option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option></select></label>

              {first.t === 'line' && (
                <div className="space-y-2">
                  <label className="flex items-center gap-2 text-xs text-muted"><span className="w-20">Type</span>
                    <select aria-label="Line type" className="input h-8 flex-1" value={first.kind} onChange={(e) => style('lk', (o) => (o.t === 'line' ? { kind: e.target.value as M.LineKind } : {}))}><option value="straight">Straight</option><option value="curved">Curved</option><option value="elbow">Connector (elbow)</option></select></label>
                  <div className="flex gap-4 text-xs"><label className="flex items-center gap-1.5"><input type="checkbox" checked={first.tail} onChange={(e) => style('tail', (o) => (o.t === 'line' ? { tail: e.target.checked } : {}))} />Arrow at start</label>
                    <label className="flex items-center gap-1.5"><input type="checkbox" checked={first.head} onChange={(e) => style('head', (o) => (o.t === 'line' ? { head: e.target.checked } : {}))} />Arrow at end</label></div>
                </div>
              )}

              {first.t === 'shape' && one && (
                <div className="space-y-2">
                  <label className="block text-xs text-muted">Text<textarea id="draw-text" rows={3} maxLength={2000} disabled={one.locked} value={one.t === 'shape' ? one.text : ''} onChange={(e) => style('text', (o) => (o.t === 'shape' ? { text: e.target.value } : {}))} className="input mt-0.5 w-full" /></label>
                  <Range label="Font size" value={first.fs} min={8} max={72} step={1} suffix="px" onChange={(v) => style('fs', (o) => (o.t === 'shape' ? { fs: v } : {}))} />
                  <ColorField label="Text colour" value={first.tc} onChange={(v) => style('tc', (o) => (o.t === 'shape' ? { tc: v } : {}))} />
                  <label className="flex items-center gap-2 text-xs text-muted"><span className="w-20">Decoration</span>
                    <select aria-label="Text decoration" className="input h-8 flex-1" value={first.deco} onChange={(e) => style('deco', (o) => (o.t === 'shape' ? { deco: e.target.value as '' | 'underline' | 'strike' } : {}))}><option value="">None</option><option value="underline">Underline</option><option value="strike">Strike-through</option></select></label>
                </div>
              )}

              {one?.t === 'chart' && <ChartEditor chart={one} locked={one.locked} onChange={(fn) => commitStyle('chart', M.patchObjs(objs, sel, (o) => (o.t === 'chart' ? fn(o) : {})))} />}

              {one && <div className="grid grid-cols-2 gap-2 text-xs text-muted">
                {(['x', 'y', 'w', 'h'] as const).map((f) => (
                  <label key={f}>{f === 'x' ? 'X' : f === 'y' ? 'Y' : f === 'w' ? 'Width' : 'Height'}
                    <input type="number" aria-label={f} disabled={one.locked} value={Math.round(one[f])} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) style(`geo-${f}`, () => ({ [f]: f === 'w' || f === 'h' ? Math.max(0, v) : v })) }} className="input mt-0.5 w-full" /></label>
                ))}
                <label className="col-span-2">Rotation (°)<input type="number" aria-label="Rotation" disabled={one.locked} value={Math.round(one.rot)} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) style('rot', () => ({ rot: v })) }} className="input mt-0.5 w-full" /></label>
              </div>}
              {allLocked && <p className="text-xs text-warn">Locked objects can be selected but not changed. Press the lock button to unlock.</p>}
            </section>
          )}
        </aside>
      </div>
    </div>
  )
}

function ColorField({ label, value, onChange, none }: { label: string; value: string; onChange: (v: string) => void; none?: boolean }) {
  const hex = toHex(value)
  return (
    <div className="flex items-center gap-2 text-xs text-muted">
      <span className="w-20">{label}</span>
      <input type="color" aria-label={label} value={hex} onChange={(e) => onChange(e.target.value)} className="h-8 w-12 cursor-pointer rounded-lg border border-line bg-transparent p-0.5" />
      {none && <label className="flex items-center gap-1"><input type="checkbox" checked={value === 'none'} onChange={(e) => onChange(e.target.checked ? 'none' : hex)} />None</label>}
    </div>
  )
}

function Range({ label, value, min, max, step, suffix, onChange }: { label: string; value: number; min: number; max: number; step: number; suffix: string; onChange: (v: number) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs text-muted">
      <span className="w-20 shrink-0">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="min-w-0 flex-1 accent-[rgb(var(--accent))]" />
      <span className="w-12 shrink-0 text-end tabular-nums text-fg">{value}{suffix}</span>
    </label>
  )
}

/** Editable data table for a chart: labels down the side, one column per series. */
function ChartEditor({ chart, locked, onChange }: { chart: ChartObj; locked: boolean; onChange: (fn: (c: ChartObj) => Partial<ChartObj>) => void }) {
  const pie = chart.kind === 'pie' || chart.kind === 'donut'
  const kinds: [M.ChartKind, string][] = [['bar', 'Bar'], ['hbar', 'Horizontal bar'], ['line', 'Line'], ['area', 'Area'], ['pie', 'Pie'], ['donut', 'Donut']]
  const setCell = (si: number, ri: number, v: string) => onChange((c) => ({ series: c.series.map((s, i) => (i === si ? { ...s, values: s.values.map((x, j) => (j === ri ? (Number.isFinite(Number(v)) ? Number(v) : 0) : x)) } : s)) }))
  return (
    <fieldset disabled={locked} className="space-y-2 border-t border-line pt-3">
      <legend className="text-xs font-bold uppercase tracking-wide text-muted">Chart data</legend>
      <input aria-label="Chart title" placeholder="Chart title" maxLength={120} value={chart.title} onChange={(e) => onChange(() => ({ title: e.target.value }))} className="input w-full" />
      <select aria-label="Chart type" className="input h-8 w-full" value={chart.kind} onChange={(e) => onChange(() => ({ kind: e.target.value as M.ChartKind }))}>{kinds.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead><tr><th className="p-0.5 text-start font-medium text-muted">Label</th>
            {(pie ? chart.series.slice(0, 1) : chart.series).map((s, si) => (
              <th key={si} className="p-0.5"><input aria-label={`Series ${si + 1} name`} value={s.name} maxLength={40} onChange={(e) => onChange((c) => ({ series: c.series.map((x, i) => (i === si ? { ...x, name: e.target.value } : x)) }))} className="input h-7 w-20 px-1 text-xs" />
                {!pie && chart.series.length > 1 && <button type="button" aria-label={`Remove series ${s.name}`} className="ms-0.5 text-danger" onClick={() => onChange((c) => ({ series: c.series.filter((_, i) => i !== si) }))}><X className="inline h-3 w-3" /></button>}</th>
            ))}<th /></tr></thead>
          <tbody>
            {chart.labels.map((l, ri) => (
              <tr key={ri}>
                <td className="p-0.5"><input aria-label={`Row ${ri + 1} label`} value={l} maxLength={40} onChange={(e) => onChange((c) => ({ labels: c.labels.map((x, i) => (i === ri ? e.target.value : x)) }))} className="input h-7 w-20 px-1 text-xs" /></td>
                {(pie ? chart.series.slice(0, 1) : chart.series).map((s, si) => <td key={si} className="p-0.5"><input aria-label={`${l || `Row ${ri + 1}`} ${s.name}`} inputMode="decimal" value={s.values[ri] ?? 0} onChange={(e) => setCell(si, ri, e.target.value)} className="input h-7 w-16 px-1 text-xs" /></td>)}
                <td className="p-0.5"><button type="button" aria-label={`Remove row ${l || ri + 1}`} disabled={chart.labels.length <= 1} className="text-danger disabled:opacity-30" onClick={() => onChange((c) => ({ labels: c.labels.filter((_, i) => i !== ri), series: c.series.map((s) => ({ ...s, values: s.values.filter((_, i) => i !== ri) })) }))}><X className="h-3.5 w-3.5" /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" icon={Plus} disabled={chart.labels.length >= 40} onClick={() => onChange((c) => ({ labels: [...c.labels, `Item ${c.labels.length + 1}`], series: c.series.map((s) => ({ ...s, values: [...s.values, 0] })) }))}>Row</Button>
        {!pie && <Button size="sm" icon={Plus} disabled={chart.series.length >= 6} onClick={() => onChange((c) => ({ series: [...c.series, { name: `Series ${c.series.length + 1}`, values: c.labels.map(() => 0), color: M.CHART_COLORS[c.series.length % M.CHART_COLORS.length] }] }))}>Series</Button>}
      </div>
    </fieldset>
  )
}
