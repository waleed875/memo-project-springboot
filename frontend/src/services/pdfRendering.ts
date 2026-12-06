// Use PDF.js's official compatibility build and matching worker: the generic
// build uses newer JS APIs (e.g. Map.getOrInsertComputed) that Chromium 140
// and older enterprise browser installations may not implement.
import { getDocument, GlobalWorkerOptions, AnnotationMode } from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerUrl

export function loadPdf(data: Uint8Array) {
  const root = new URL(import.meta.env.BASE_URL + 'pdfjs/', window.location.href).href
  return getDocument({
    data,
    cMapUrl: root + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: root + 'standard_fonts/',
    wasmUrl: root + 'wasm/',
    iccUrl: root + 'iccs/',
    enableXfa: false,
    maxImageSize: 16_000_000,
  })
}

export type PdfLoadingTask = ReturnType<typeof loadPdf>
export type PdfDocument = Awaited<PdfLoadingTask['promise']>
export type PdfRenderTask = ReturnType<Awaited<ReturnType<PdfDocument['getPage']>>['render']>

export function renderPdfPage(page: Awaited<ReturnType<PdfDocument['getPage']>>,
  canvas: HTMLCanvasElement, zoom: number) {
  const base = page.getViewport({ scale: 1 })
  if (!Number.isFinite(base.width) || !Number.isFinite(base.height) || base.width <= 0 || base.height <= 0) {
    throw new Error('أبعاد صفحة PDF غير صالحة.')
  }
  const scale = Math.min(zoom, 4096 / base.width, 4096 / base.height,
    Math.sqrt(8_000_000 / base.width / base.height))
  const viewport = page.getViewport({ scale })
  canvas.width = Math.max(1, Math.floor(viewport.width))
  canvas.height = Math.max(1, Math.floor(viewport.height))
  return page.render({ canvas, viewport, annotationMode: AnnotationMode.DISABLE })
}
