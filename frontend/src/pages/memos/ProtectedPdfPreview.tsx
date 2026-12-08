import { useEffect, useRef, useState } from 'react'
import { api } from '../../services/api'
import type { PdfDocument, PdfLoadingTask, PdfRenderTask } from '../../services/pdfRendering'

type Props = { noteId: string; attachmentId: string; fileName: string; invoice?: boolean }

export function ProtectedPdfPreview(props: Props) {
  return <PdfContent key={JSON.stringify([props.noteId, props.attachmentId, props.invoice])} {...props} />
}

// Reuse the bounded PDF.js renderer for files that have not been uploaded.
export function LocalPdfPreview({ file }: { file: File }) {
  return <PdfContent noteId="" attachmentId="" fileName={file.name} localFile={file} />
}

function PdfContent({ noteId, attachmentId, fileName, invoice, localFile }: Props & { localFile?: File }) {
  const [attempt, setAttempt] = useState(0)
  const [document, setDocument] = useState<PdfDocument | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [zoom, setZoom] = useState(1.3)
  // Readiness belongs to the exact rendered document/page/zoom, not the
  // previous canvas. Invalidate synchronously when navigation changes state.
  const [painted, setPainted] = useState<{ document: PdfDocument; page: number; zoom: number } | null>(null)
  const ready = painted !== null && painted.document === document &&
    painted.page === page && painted.zoom === zoom
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    let task: PdfLoadingTask | undefined
    setDocument(null)
    setError(null)
    setPage(1)
    setPainted(null)
    void (async () => {
      try {
        const blob = localFile ?? await (invoice ? api.getPdfPreview(noteId, attachmentId, controller.signal, true) : api.getPdfPreview(noteId, attachmentId, controller.signal))
        const data = new Uint8Array(await blob.arrayBuffer())
        const { loadPdf } = await import('../../services/pdfRendering')
        if (controller.signal.aborted) return
        task = loadPdf(data)
        const loaded = await task.promise
        if (!controller.signal.aborted) setDocument(loaded)
      } catch (reason) {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'تعذر تحميل ملف PDF.')
      }
    })()
    return () => {
      controller.abort()
      if (task) void task.destroy().catch(() => {})
    }
  }, [noteId, attachmentId, attempt, invoice, localFile])

  useEffect(() => {
    if (!document || !canvas.current) return
    let cancelled = false
    let rendering: PdfRenderTask | undefined
    const element = canvas.current
    setPainted(null)
    // A detached canvas isolates an old asynchronous render from the visible one.
    const buffer = window.document.createElement('canvas')
    void (async () => {
      try {
        const { renderPdfPage } = await import('../../services/pdfRendering')
        const pdfPage = await document.getPage(page)
        if (cancelled) return
        rendering = renderPdfPage(pdfPage, buffer, zoom)
        await rendering.promise
        if (cancelled) return
        element.width = buffer.width
        element.height = buffer.height
        const context = element.getContext('2d')
        if (!context) throw new Error('تعذر تهيئة لوحة معاينة PDF.')
        context.drawImage(buffer, 0, 0)
        setPainted({ document, page, zoom })
      } catch (reason) {
        if (!cancelled) {
          // Record only a technical category, never document bytes or contents.
          const category = reason instanceof TypeError ? 'TypeError' :
            reason instanceof RangeError ? 'RangeError' :
              reason instanceof Error ? reason.name : 'UnknownError'
          console.warn('PDF.js render failed:', category,
            'Map.getOrInsertComputed supported:', typeof (Map.prototype as unknown as Record<string, unknown>).getOrInsertComputed === 'function')
          setError('تعذر عرض صفحة PDF. يرجى إعادة المحاولة.')
        }
      } finally {
        buffer.width = 0
        buffer.height = 0
      }
    })()
    return () => {
      cancelled = true
      rendering?.cancel()
      element.width = 0
      element.height = 0
    }
  }, [document, page, zoom])

  if (error) return <div role="alert" className="space-y-3 p-4 text-center text-sm text-rose-300">
    <p>{error}</p>
    <button type="button" onClick={() => { setDocument(null); setPainted(null); setError(null); setAttempt(value => value + 1) }}
      className="rounded-lg border border-slate-600 px-3 py-2 text-slate-200">إعادة محاولة المعاينة</button>
  </div>
  if (!document) return <p role="status" className="p-4 text-sm text-slate-400">جارٍ تحميل ملف PDF...</p>
  return <section aria-label={'معاينة PDF: ' + fileName} className="w-full space-y-3">
    <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-slate-200">
      <button type="button" disabled={page <= 1 || !ready} onClick={() => setPage(p => p - 1)} className="rounded-lg border border-slate-700 px-3 py-2 disabled:opacity-40">الصفحة السابقة</button>
      <span dir="rtl">صفحة {page} من {document.numPages}</span>
      <button type="button" disabled={page >= document.numPages || !ready} onClick={() => setPage(p => p + 1)} className="rounded-lg border border-slate-700 px-3 py-2 disabled:opacity-40">الصفحة التالية</button>
      <button type="button" disabled={zoom <= 0.5 || !ready} onClick={() => setZoom(z => Math.max(0.5, z - 0.25))} className="rounded-lg border border-slate-700 px-3 py-2 disabled:opacity-40">تصغير</button>
      <span>{Math.round(zoom * 100)}%</span>
      <button type="button" disabled={zoom >= 2.5 || !ready} onClick={() => setZoom(z => Math.min(2.5, z + 0.25))} className="rounded-lg border border-slate-700 px-3 py-2 disabled:opacity-40">تكبير</button>
    </div>
    {!ready && <p role="status" className="text-center text-sm text-slate-400">جارٍ عرض الصفحة...</p>}
    <div className="max-h-[72vh] overflow-auto rounded-lg bg-slate-950 p-2">
      <canvas ref={canvas} role="img" aria-label={fileName} data-pdf-ready={ready ? 'true' : 'false'}
        className={'mx-auto bg-white shadow ' + (ready ? '' : 'invisible')} />
    </div>
  </section>
}
