import { useRef, useState } from 'react'
import { api } from '../../services/api'
import type { NoteAttachmentModel } from '../../types/memo'

type Props = {
  noteId: string
  updatedAt: string
  attachments: NoteAttachmentModel[]
  disabled?: boolean
  owner?: boolean
  onRefresh: () => Promise<void>
}

export function AdminAttachmentActions({ noteId, updatedAt, attachments, disabled, owner = false, onRefresh }: Props) {
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [replaceId, setReplaceId] = useState<string | null>(null)
  const [replacement, setReplacement] = useState<File | null>(null)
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
    setReplaceId(null)
    setReplacement(null)
    try {
      await action()
      setFiles([])
      if (input.current) input.current.value = ''
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'تعذر تعديل المرفق.')
      // Even a network failure may have committed. Require a fresh selection.
      setFiles([])
      if (input.current) input.current.value = ''
    } finally {
      setStale(true)
      lock.current = false
      await refresh()
    }
  }

  const blocked = busy || disabled || stale || !updatedAt
  const validFile = files.length > 0 && files.length <= 10 && files.reduce((sum,file) => sum + file.size, 0) <= 10 * 1024 * 1024 &&
    files.every(file => file.size > 0 && /\.(pdf|png|jpe?g|bmp|gif|tiff?)$/i.test(file.name))
  const validReplacement = replacement && replacement.size > 0 && replacement.size <= 10 * 1024 * 1024 && /\.(pdf|png|jpe?g|bmp|gif|tiff?)$/i.test(replacement.name)
  return <section aria-label="إدارة مرفقات المذكرة" className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
    <h3 className="text-xs font-bold text-slate-200">إدارة المرفقات</h3>
    {!owner && <>
    <p className="text-xs text-slate-400">رفع حتى عشرة ملفات في عملية واحدة، بإجمالي 10 ميغابايت. تُحفظ الدفعة كاملة أو تُرفض كاملة.</p>
    <div className="flex flex-wrap items-center gap-2">
      <label className="text-xs text-slate-300">اختيار مرفق جديد
        <input ref={input} type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.bmp,.gif,.tif,.tiff"
          disabled={blocked} onChange={event => { setFiles(Array.from(event.target.files || [])); setError('') }}
          className="block max-w-full text-xs text-slate-300" />
      </label>
      <button type="button" disabled={blocked || !validFile} onClick={() => {
        if (validFile) void mutate(() => files.length === 1 ? api.uploadAdminAttachment(noteId, updatedAt, files[0]) : api.uploadAdminAttachmentBatch(noteId, updatedAt, files))
      }} className="rounded-lg border border-teal-600 px-3 py-2 text-xs text-teal-200 disabled:opacity-40">{files.length > 1 ? 'رفع المرفقات' : 'رفع المرفق'}</button>
    </div>
    {files.length > 0 && <p className="text-xs text-slate-300">عدد الملفات المختارة: {files.length}</p>}
    {files.length > 0 && !validFile && <p role="alert" className="text-xs text-rose-300">اختر ملفات مدعومة غير فارغة، بحد أقصى عشرة ملفات وإجمالي 10 ميغابايت.</p>}
    </>}
    {owner && <p className="text-xs text-slate-400">يمكن حذف أو استبدال مرفقات مسودتك أو المذكرة المعادة. إضافة ملف جديد متاحة من محرر المذكرة بعد اعتمادها.</p>}
    {attachments.map(attachment => <div key={attachment.id} className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
      <span className="flex-1 break-all">{attachment.fileName}</span>
      {attachment.id === 'primary' ? <span className="text-slate-400">مرفق تاريخي — قراءة فقط</span> :
        replaceId === attachment.id ? <>
          <label>اختيار الملف البديل<input type="file" accept=".pdf,.png,.jpg,.jpeg,.bmp,.gif,.tif,.tiff" disabled={blocked} onChange={event => setReplacement(event.target.files?.[0] ?? null)} /></label>
          <span>سيحل الملف الجديد محل الملف المحدد فقط.</span>
          {replacement && !validReplacement && <p role="alert">الملف البديل غير مدعوم أو يتجاوز 10 ميغابايت.</p>}
          <button type="button" disabled={blocked || !validReplacement} onClick={() => { if (replacement && validReplacement) void mutate(() => (owner ? api.replaceOwnerAttachment : api.replaceAdminAttachment)(noteId, attachment.id, updatedAt, replacement)) }}>تأكيد الاستبدال</button>
          <button type="button" disabled={busy} onClick={() => { setReplaceId(null); setReplacement(null) }}>إلغاء</button>
        </> : confirmId === attachment.id ? <>
          <span>تأكيد حذف المرفق؟</span>
          <button type="button" disabled={blocked} onClick={() => void mutate(() => (owner ? api.deleteOwnerAttachment : api.deleteAdminAttachment)(noteId, attachment.id, updatedAt))}
            className="rounded-lg border border-rose-600 px-2 py-1 text-rose-300">تأكيد الحذف</button>
          <button type="button" disabled={busy} onClick={() => setConfirmId(null)} className="px-2 py-1">إلغاء</button>
        </> : <>
          <button type="button" disabled={blocked} aria-label={'استبدال ' + attachment.fileName} onClick={() => { setConfirmId(null); setReplaceId(attachment.id); setReplacement(null) }} className="rounded-lg border border-teal-600 px-2 py-1 text-teal-200 disabled:opacity-40">استبدال</button>
          <button type="button" disabled={blocked} aria-label={'حذف ' + attachment.fileName}
            onClick={() => { setReplaceId(null); setReplacement(null); setConfirmId(attachment.id) }} className="rounded-lg border border-slate-700 px-2 py-1 text-rose-300 disabled:opacity-40">حذف</button>
        </>}
    </div>)}
    {busy && <p role="status" className="text-xs text-slate-400">جارٍ تنفيذ العملية وتحديث المذكرة...</p>}
    {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    {stale && !busy && <div className="text-xs text-slate-400">تعذر التحقق من الحالة الحالية. <button type="button" onClick={() => void refresh()} className="underline">تحديث المرفقات</button></div>}
  </section>
}
