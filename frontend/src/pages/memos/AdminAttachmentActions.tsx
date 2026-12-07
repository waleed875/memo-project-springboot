import { useRef, useState } from 'react'
import { api } from '../../services/api'
import type { NoteAttachmentModel } from '../../types/memo'

type Props = {
  noteId: string
  updatedAt: string
  attachments: NoteAttachmentModel[]
  disabled?: boolean
  onRefresh: () => Promise<void>
}

export function AdminAttachmentActions({ noteId, updatedAt, attachments, disabled, onRefresh }: Props) {
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const lock = useRef(false)
  const input = useRef<HTMLInputElement>(null)

  async function refresh() {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    try { await onRefresh(); setStale(false) }
    catch { setError('تعذر تحديث المرفقات. أعد فتح المذكرة قبل أي تعديل.') }
    finally { lock.current = false; setBusy(false) }
  }

  async function mutate(action: () => Promise<unknown>) {
    if (lock.current || disabled || stale || !updatedAt) return
    lock.current = true
    setBusy(true)
    setError('')
    setConfirmId(null)
    try {
      await action()
      setFile(null)
      if (input.current) input.current.value = ''
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'تعذر تعديل المرفق.')
      // Even a network failure may have committed. Do not retry blindly.
    } finally {
      setStale(true)
      lock.current = false
      await refresh()
    }
  }

  const blocked = busy || disabled || stale || !updatedAt
  const validFile = file && file.size > 0 && file.size <= 10 * 1024 * 1024 &&
    /\.(pdf|png|jpe?g|bmp|gif|tiff?)$/i.test(file.name)
  return <section aria-label="إدارة مرفقات المذكرة" className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
    <h3 className="text-xs font-bold text-slate-200">إدارة المرفقات</h3>
    <p className="text-xs text-slate-400">رفع ملف واحد في كل عملية، بحد أقصى 10 ميغابايت. يخضع الملف لفحص الخادم.</p>
    <div className="flex flex-wrap items-center gap-2">
      <label className="text-xs text-slate-300">اختيار مرفق جديد
        <input ref={input} type="file" accept=".pdf,.png,.jpg,.jpeg,.bmp,.gif,.tif,.tiff"
          disabled={blocked} onChange={event => { setFile(event.target.files?.[0] || null); setError('') }}
          className="block max-w-full text-xs text-slate-300" />
      </label>
      <button type="button" disabled={blocked || !validFile} onClick={() => {
        if (file && validFile) void mutate(() => api.uploadAdminAttachment(noteId, updatedAt, file))
      }} className="rounded-lg border border-teal-600 px-3 py-2 text-xs text-teal-200 disabled:opacity-40">رفع المرفق</button>
    </div>
    {file && !validFile && <p role="alert" className="text-xs text-rose-300">اختر ملفاً مدعوماً غير فارغ لا يتجاوز 10 ميغابايت.</p>}
    {attachments.map(attachment => <div key={attachment.id} className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
      <span className="flex-1 break-all">{attachment.fileName}</span>
      {attachment.id === 'primary' ? <span className="text-slate-400">مرفق تاريخي — قراءة فقط</span> :
        confirmId === attachment.id ? <>
          <span>تأكيد حذف المرفق؟</span>
          <button type="button" disabled={blocked} onClick={() => void mutate(() => api.deleteAdminAttachment(noteId, attachment.id, updatedAt))}
            className="rounded-lg border border-rose-600 px-2 py-1 text-rose-300">تأكيد الحذف</button>
          <button type="button" disabled={busy} onClick={() => setConfirmId(null)} className="px-2 py-1">إلغاء</button>
        </> : <button type="button" disabled={blocked} aria-label={'حذف ' + attachment.fileName}
          onClick={() => setConfirmId(attachment.id)} className="rounded-lg border border-slate-700 px-2 py-1 text-rose-300 disabled:opacity-40">حذف</button>}
    </div>)}
    {busy && <p role="status" className="text-xs text-slate-400">جارٍ تنفيذ العملية وتحديث المذكرة...</p>}
    {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    {stale && !busy && <div className="text-xs text-slate-400">تعذر التحقق من الحالة الحالية. <button type="button" onClick={() => void refresh()} className="underline">تحديث المرفقات</button></div>}
  </section>
}
