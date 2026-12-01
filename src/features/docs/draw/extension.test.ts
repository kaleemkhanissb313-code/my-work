import { describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import { DrawingNode } from './extension'
import { inlineDrawingsAsPng } from './export'
import { newChart, newShape, parseObjects, type Obj } from './model'

const make = (content = '') => new Editor({ extensions: [StarterKit, Image.configure({ allowBase64: true }), DrawingNode], content })
const objects: Obj[] = [{ ...newShape('star', 10, 10, 120, 100, { text: 'Hi' }), id: 'a' }, { ...newChart('pie', 200, 10), id: 'b' }]

describe('drawing node', () => {
  it('saves into the document HTML and reopens with all objects editable', () => {
    const ed = make('<p>Before</p>')
    ed.chain().insertContent({ type: 'drawing', attrs: { objects: JSON.stringify(objects), w: 640, h: 300, bg: '#ffffff', align: 'center', scale: 0.5 } }).run()
    const html = ed.getHTML()
    expect(html).toContain('data-gx-drawing')
    expect(html).toContain('src="data:image/svg+xml')
    ed.destroy()

    const reopened = make(html)
    let found: Record<string, unknown> | null = null
    reopened.state.doc.descendants((n) => { if (n.type.name === 'drawing') found = n.attrs })
    expect(found).not.toBeNull()
    const a = found as unknown as { objects: string; w: number; h: number; bg: string; align: string; scale: number }
    expect(parseObjects(a.objects).map((o) => o.id)).toEqual(['a', 'b'])
    expect(a).toMatchObject({ w: 640, h: 300, bg: '#ffffff', align: 'center', scale: 0.5 })
    // Not swallowed by the plain Image node.
    let images = 0
    reopened.state.doc.descendants((n) => { if (n.type.name === 'image') images++ })
    expect(images).toBe(0)
    reopened.destroy()
  })

  it('keeps ordinary images as images', () => {
    const ed = make('<img src="https://example.com/a.png">')
    const kinds: string[] = []
    ed.state.doc.descendants((n) => { kinds.push(n.type.name) })
    expect(kinds).toContain('image')
    expect(kinds).not.toContain('drawing')
    ed.destroy()
  })

  it('sanitises tampered stored data when re-rendering', () => {
    const ed = make('<img data-gx-drawing="1" data-objects=\'[{"t":"shape","kind":"rect","fill":"red;}</svg><script>x</script>","text":"<b>"}]\' data-w="99999" data-align="evil" src="javascript:alert(1)">')
    const html = ed.getHTML()
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('<script>')
    expect(html).toContain('data-align="left"')
    expect(html).toContain('data-w="720"')
    ed.destroy()
  })

  it('leaves html without drawings untouched for Word export', async () => {
    expect(await inlineDrawingsAsPng('<p>x</p>')).toBe('<p>x</p>')
  })
})
