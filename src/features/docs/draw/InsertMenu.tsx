import { useEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/react'
import { AlignCenter, AlignLeft, AlignRight, ChevronDown, Pencil, Plus, Trash2, X } from 'lucide-react'
import { Button, IconButton } from '@/components/ui'
import { cn } from '@/lib/cn'
import { CATALOG, type Initial } from './catalog'
import { shapePath } from './model'

/**
 * Word-style "Insert" menu: category tabs + item grid. A popover on tablets/desktops, a bottom sheet on phones.
 * Picking an item opens the drawing editor with that tool, diagram or chart ready.
 */
export function InsertMenu({ onPick }: { onPick: (i: Initial) => void }) {
  const [open, setOpen] = useState(false)
  const [cat, setCat] = useState<string>(CATALOG[0].id)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k)
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k) }
  }, [open])
  const current = CATALOG.find((c) => c.id === cat) ?? CATALOG[0]

  return (
    <div className="relative" ref={ref}>
      <Button size="sm" variant="primary" icon={Plus} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        Insert<ChevronDown className="h-3.5 w-3.5" aria-hidden />
      </Button>
      {open && (
        <>
          <div className="fixed inset-0 z-30 bg-black/30 sm:hidden" aria-hidden onClick={() => setOpen(false)} />
          <div role="dialog" aria-label="Insert shapes, drawings, diagrams and charts"
            className="glass fixed inset-x-0 bottom-0 z-40 flex max-h-[72vh] flex-col rounded-t-2xl p-2 sm:absolute sm:inset-x-auto sm:bottom-auto sm:start-0 sm:top-full sm:mt-1 sm:max-h-[28rem] sm:w-[27rem] sm:rounded-2xl">
            <div className="mb-1 flex items-center justify-between px-1 sm:hidden"><span className="text-sm font-bold">Insert</span><IconButton icon={X} label="Close" onClick={() => setOpen(false)} /></div>
            <div role="tablist" aria-label="Insert categories" className="flex gap-1 overflow-x-auto pb-1" style={{ scrollbarWidth: 'thin' }}>
              {CATALOG.map((c) => (
                <button key={c.id} type="button" role="tab" aria-selected={cat === c.id} onClick={() => setCat(c.id)}
                  className={cn('flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold', cat === c.id ? 'bg-accent/10 text-accent' : 'text-muted hover:bg-raised')}>
                  <c.icon className="h-4 w-4" aria-hidden />{c.label}
                </button>
              ))}
            </div>
            <div role="group" aria-label={current.label} className="grid grid-cols-3 gap-1.5 overflow-y-auto p-1 min-[420px]:grid-cols-4 sm:grid-cols-4">
              {current.items.map((it) => (
                <button key={it.id} type="button" title={it.label}
                  className="flex h-[4.25rem] flex-col items-center justify-center gap-1 rounded-xl border border-line bg-surface px-1 text-center text-[11px] leading-tight hover:border-accent hover:bg-accent/5"
                  onClick={() => { setOpen(false); onPick(it.initial) }}>
                  {it.shape ? <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden><path d={shapePath(it.shape, 20, 20)} transform="translate(2 2)" fill="currentColor" fillOpacity=".18" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg>
                    : it.icon && <it.icon className="h-5 w-5" aria-hidden />}
                  <span className="line-clamp-2">{it.label}</span>
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  )
}

/** Shown while a drawing is selected in the document: edit it, align it, resize it or remove it. */
export function DrawingBar({ editor, onEdit }: { editor: Editor; onEdit: (pos: number) => void }) {
  if (!editor.isActive('drawing')) return null
  const a = editor.getAttributes('drawing') as { align: string; scale: number }
  const set = (attrs: Record<string, unknown>) => editor.chain().focus().updateAttributes('drawing', attrs).run()
  return (
    <div role="toolbar" aria-label="Selected drawing" className="flex flex-wrap items-center gap-1 ps-1">
      <span className="mx-1 h-6 w-px bg-line" aria-hidden />
      <Button size="sm" icon={Pencil} onClick={() => onEdit(editor.state.selection.from)}>Edit shapes</Button>
      <IconButton icon={AlignLeft} label="Align drawing left" active={a.align === 'left'} onClick={() => set({ align: 'left' })} />
      <IconButton icon={AlignCenter} label="Center drawing" active={a.align === 'center'} onClick={() => set({ align: 'center' })} />
      <IconButton icon={AlignRight} label="Align drawing right" active={a.align === 'right'} onClick={() => set({ align: 'right' })} />
      <select aria-label="Drawing size" className="input h-9 w-[84px] px-2 text-xs" value={String(a.scale)} onChange={(e) => set({ scale: Number(e.target.value) })}>
        {[1, 0.75, 0.5, 0.33].map((s) => <option key={s} value={String(s)}>{Math.round(s * 100)}%</option>)}
        {![1, 0.75, 0.5, 0.33].includes(a.scale) && <option value={String(a.scale)}>{Math.round(a.scale * 100)}%</option>}
      </select>
      <IconButton icon={Trash2} label="Delete drawing" className="text-danger" onClick={() => editor.chain().focus().deleteSelection().run()} />
    </div>
  )
}
