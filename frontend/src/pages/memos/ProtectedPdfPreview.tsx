import { useEffect, useState } from 'react'
import { api } from '../../services/api'

type Props = { noteId: string; attachmentId: string; fileName: string }

/** The keyed child never renders an earlier file while a new one is loading. */
export function ProtectedPdfPreview(props: Props) {
  // A browser with no inline PDF renderer can turn even a blob iframe into
  // an involuntary download. Fail visibly instead of starting that download.
  if (navigator.pdfViewerEnabled === false) {
    return <p role="alert" className="p-4 text-center text-sm text-amber-300">
      متصفحك لا يدعم عرض PDF داخل النافذة. يمكنك اختيار «تحميل نسخة» أو استخدام متصفح يدعم المعاينة.
    </p>
  }
  return <PdfContent key={JSON.stringify([props.noteId, props.attachmentId])} {...props} />
}

function PdfContent({ noteId, attachmentId, fileName }: Props) {
  const [attempt, setAttempt] = useState(0)
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    let objectUrl: string | null = null
    setUrl(null)
    setError(null)
    api.getPdfPreview(noteId, attachmentId, controller.signal).then(blob => {
      if (controller.signal.aborted) return
      objectUrl = URL.createObjectURL(blob)
      setUrl(objectUrl)
    }).catch(reason => {
      if (!controller.signal.aborted) {
        setError(reason instanceof Error ? reason.message : 'تعذر تحميل ملف PDF.')
      }
    })
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [noteId, attachmentId, attempt])

  if (error) return <div role="alert" className="space-y-3 p-4 text-center text-sm text-rose-300">
    <p>{error}</p>
    <button type="button" onClick={() => { setError(null); setAttempt(value => value + 1) }}
      className="rounded-lg border border-slate-600 px-3 py-2 text-slate-200">إعادة محاولة المعاينة</button>
  </div>
  if (!url) return <p role="status" className="p-4 text-sm text-slate-400">جارٍ تحميل ملف PDF...</p>
  return <iframe src={url} title={fileName} className="w-full h-[78vh] rounded-lg border border-slate-700 bg-white" />
}
