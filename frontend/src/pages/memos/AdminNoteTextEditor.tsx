import { useId, useRef, useState } from 'react'
import { api } from '../../services/api'
import type { NoteModel } from '../../types/memo'

type Props = {
  note: NoteModel
  disabled?: boolean
  onRefresh: () => Promise<NoteModel>
}

/** Separate admin text command; never sends a full legacy note replacement. */
export function AdminNoteTextEditor({ note, disabled, onRefresh }: Props) {
  const [draft, setDraft] = useState<{ text: string; revision: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [blocked, setBlocked] = useState(false)
  const lock = useRef(false)
  const textId = useId()
  const changedRevision = draft !== null && draft.revision !== note.updatedAt

  async function reload() {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    try {
      await onRefresh()
      setDraft(null)
      setBlocked(false)
      setMessage('تم تحديث بيانات المذكرة. راجع النص الحالي قبل تعديله.')
    } catch {
      setBlocked(true)
      setMessage('تعذر تحديث المذكرة. أعد فتحها قبل أي تعديل.')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  async function save() {
    if (lock.current || disabled || blocked || changedRevision || !draft || !draft.revision) return
    lock.current = true
    setBusy(true)
    setMessage('')
    const text = draft.text.trim() ? draft.text : null
    try {
      await api.editAdminNoteText(note.id, draft.revision, text)
      const current = await onRefresh()
      if ((current.notes ?? null) !== text) throw new Error('تعذر التحقق من النص المحفوظ.')
      setDraft(null)
      setMessage('تم حفظ الملاحظات الإدارية بنجاح.')
    } catch (reason) {
      setBlocked(true)
      setMessage((reason instanceof Error ? reason.message : 'تعذر تأكيد نتيجة الحفظ.') + ' حدّث المذكرة قبل إعادة المحاولة.')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return <section aria-label="تعديل ملاحظات المذكرة إدارياً" className="space-y-2 rounded-xl border border-slate-700 bg-slate-900/60 p-3">
    <p className="text-xs text-slate-400">تعديل الملاحظات العامة فقط، دون تغيير حالة المذكرة أو اعتمادها أو مؤشراتها.</p>
    {draft === null ? <button type="button" disabled={disabled || blocked || busy || !note.updatedAt}
      onClick={() => { setMessage(''); setDraft({ text: note.notes ?? '', revision: note.updatedAt }) }}
      className="rounded-lg border border-teal-600 px-3 py-2 text-xs text-teal-200 disabled:opacity-40">تعديل الملاحظات إدارياً</button> : <>
      <label htmlFor={textId} className="block text-xs text-slate-300">الملاحظات الإدارية</label>
        <textarea id={textId} value={draft.text} disabled={disabled || busy || blocked || changedRevision}
          onChange={event => setDraft({ ...draft, text: event.target.value })}
          className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-800 p-2 text-sm" rows={3} />
      <button type="button" disabled={disabled || busy || blocked || changedRevision || !draft.revision || draft.text === (note.notes ?? '')}
        onClick={() => void save()} className="rounded-lg border border-teal-600 px-3 py-2 text-xs text-teal-200 disabled:opacity-40">حفظ الملاحظات الإدارية</button>
      <button type="button" disabled={busy} onClick={() => setDraft(null)} className="px-3 py-2 text-xs">إلغاء التعديل</button>
    </>}
    {changedRevision && <p role="alert" className="text-xs text-amber-300">تغيرت نسخة المذكرة. حدّث البيانات قبل الحفظ.</p>}
    {message && <p role={blocked ? 'alert' : 'status'} className="text-xs text-slate-300">{message}</p>}
    {(blocked || changedRevision) && <button type="button" disabled={busy} onClick={() => void reload()} className="text-xs underline">تحديث بيانات المذكرة</button>}
  </section>
}
