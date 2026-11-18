import { useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Image as ImageIcon, Loader2, Paperclip, Video, X } from 'lucide-react'
import { Modal } from '@/components/ui'
import { toast } from '@/components/feedback'
import { db } from '@/lib/db'
import { uid } from '@/lib/id'
import { baseEntity } from '@/services/repo'
import { fileSize } from '@/lib/numbers'
import { makeThumbnail, readWithProgress, validateFile, kindOf } from '@/features/media/media'
import type { MediaFile } from '@/types/models'

const MAX_BY_KIND = { image: 15 * 1024 * 1024, video: 100 * 1024 * 1024, any: 25 * 1024 * 1024 }

/** Attach images, videos or documents to a record. Files are stored in the local media library. */
export function AttachmentField({ ids, onChange, accept = 'any', label, tag }: { ids: string[]; onChange: (ids: string[]) => void; accept?: 'image' | 'video' | 'any'; label: string; tag: string }) {
  const files = useLiveQuery(async (): Promise<MediaFile[]> => (ids.length ? (await db.media.bulkGet(ids)).filter((x): x is MediaFile => !!x && !x.deletedAt) : []), [ids.join(',')])
  const [progress, setProgress] = useState<{ name: string; pct: number }[]>([])
  const [preview, setPreview] = useState<{ url: string; mime: string } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const acceptAttr = accept === 'image' ? 'image/png,image/jpeg,image/webp,image/gif,image/avif' : accept === 'video' ? 'video/mp4,video/webm,video/ogg,video/quicktime' : 'image/*,application/pdf,video/mp4,video/webm,text/csv,.xlsx,.docx'

  const upload = async (list: FileList) => {
    const added: string[] = []
    for (const f of Array.from(list)) {
      const v = validateFile(f)
      if ('error' in v) { toast(`${f.name}: ${v.error}`, 'error'); continue }
      const k = kindOf(v.mime)
      if (accept === 'image' && k !== 'image') { toast(`${f.name}: please choose an image`, 'error'); continue }
      if (accept === 'video' && k !== 'video') { toast(`${f.name}: please choose a video`, 'error'); continue }
      if (v.mime === 'image/svg+xml') { toast(`${f.name}: SVG is not accepted here`, 'error'); continue }
      const max = MAX_BY_KIND[accept]
      if (f.size > max) { toast(`${f.name} is ${fileSize(f.size)}; the limit is ${fileSize(max)}`, 'error'); continue }
      setProgress((p) => [...p, { name: f.name, pct: 0 }])
      try {
        const blob = await readWithProgress(f, v.mime, (pct) => setProgress((p) => p.map((x) => (x.name === f.name ? { ...x, pct } : x))))
        const thumb = k === 'image' ? await makeThumbnail(blob) : null
        const id = uid()
        await db.media.add({ ...baseEntity(), id, name: f.name, mime: v.mime, size: f.size, blob, thumbnail: thumb, description: `Attachment · ${tag}`, tags: [tag] })
        added.push(id)
      } catch (e) { toast(`${f.name}: ${(e as Error).message}`, 'error') }
      finally { setProgress((p) => p.filter((x) => x.name !== f.name)) }
    }
    if (added.length) { onChange([...ids, ...added]); toast(`${added.length} file${added.length > 1 ? 's' : ''} attached`) }
    if (inputRef.current) inputRef.current.value = ''
  }
  const open = (id: string) => { const f = files?.find((x) => x?.id === id); if (f) setPreview({ url: URL.createObjectURL(f.blob), mime: f.mime }) }

  return (
    <div>
      <div className="label">{label}</div>
      <div className="flex flex-wrap gap-2">
        {files?.filter(Boolean).map((f) => (
          <div key={f!.id} className="group relative h-20 w-20 overflow-hidden rounded-xl border border-line bg-raised">
            <button type="button" className="h-full w-full" onClick={() => open(f!.id)} aria-label={`Preview ${f!.name}`}>
              {f!.thumbnail ? <img loading="lazy" decoding="async" src={f!.thumbnail} alt={f!.name} className="h-full w-full object-cover" /> : (
                <span className="flex h-full flex-col items-center justify-center gap-1 p-1 text-[10px] text-muted">
                  {f!.mime.startsWith('video/') ? <Video className="h-5 w-5" aria-hidden /> : <Paperclip className="h-5 w-5" aria-hidden />}<span className="line-clamp-2 break-all">{f!.name}</span>
                </span>
              )}
            </button>
            <button type="button" aria-label={`Remove ${f!.name}`} onClick={() => onChange(ids.filter((x) => x !== f!.id))}
              className="absolute end-1 top-1 grid h-7 w-7 place-items-center rounded-full bg-surface/90 text-muted shadow hover:text-danger"><X className="h-4 w-4" /></button>
          </div>
        ))}
        {progress.map((p) => (
          <div key={p.name} className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-line text-[10px] text-muted" role="status">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />{Math.round(p.pct * 100)}%
          </div>
        ))}
        <button type="button" onClick={() => inputRef.current?.click()} className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-line text-xs text-muted hover:border-accent hover:text-fg">
          {accept === 'video' ? <Video className="h-5 w-5" aria-hidden /> : <ImageIcon className="h-5 w-5" aria-hidden />}Add
        </button>
        <input ref={inputRef} type="file" hidden multiple accept={acceptAttr} onChange={(e) => e.target.files && void upload(e.target.files)} />
      </div>
      <p className="mt-1 text-[11px] text-muted">Stored privately on this device{accept === 'video' ? ' · max 100 MB' : accept === 'image' ? ' · max 15 MB' : ' · max 25 MB'}. Removing detaches the file from this record.</p>
      <Modal open={!!preview} onClose={() => { if (preview) URL.revokeObjectURL(preview.url); setPreview(null) }} title="Attachment" wide>
        {preview && <AttachmentPreview url={preview.url} mime={preview.mime} />}
      </Modal>
    </div>
  )
}

function AttachmentPreview({ url, mime }: { url: string; mime: string }) {
  if (mime.startsWith('image/')) return <img decoding="async" src={url} alt="Attachment preview" className="mx-auto max-h-[70vh] w-auto rounded-xl object-contain" />
  if (mime.startsWith('video/')) return <video src={url} controls className="max-h-[70vh] w-full rounded-xl" />
  if (mime === 'application/pdf') return <iframe src={url} title="PDF preview" className="h-[70vh] w-full rounded-xl" />
  return <a className="text-accent underline" href={url} download>Download file</a>
}
