const loadImage = (src: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const img = new Image()
  img.onload = () => resolve(img)
  img.onerror = () => reject(new Error('Could not render drawing'))
  img.src = src
})

async function svgToPng(src: string, w: number, h: number): Promise<string> {
  const img = await loadImage(src)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(w * 2); canvas.height = Math.round(h * 2)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('No canvas')
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/png')
}

/**
 * Word does not display SVG images in HTML (.doc) files, so swap each drawing's SVG for a PNG copy.
 * Drawings that cannot be rasterised are left as they were. Print / Save-as-PDF uses the SVG directly.
 */
export async function inlineDrawingsAsPng(html: string): Promise<string> {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html')
  const imgs = Array.from(doc.querySelectorAll<HTMLImageElement>('img[data-gx-drawing]'))
  if (!imgs.length) return html
  await Promise.all(imgs.map(async (img) => {
    try {
      const w = Number(img.getAttribute('data-w')) || 720, h = Number(img.getAttribute('data-h')) || 420
      img.setAttribute('src', await svgToPng(img.getAttribute('src') ?? '', w, h))
      img.setAttribute('height', String(Math.round(((Number(img.getAttribute('width')) || w) * h) / w)))
    } catch { /* keep the SVG */ }
  }))
  return doc.body.firstElementChild?.innerHTML ?? html
}
