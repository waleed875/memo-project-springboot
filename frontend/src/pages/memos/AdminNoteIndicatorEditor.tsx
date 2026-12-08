import { useRef, useState } from 'react'
import { api } from '../../services/api'
import { encodeIndicatorValue } from '../../services/indicatorValues'
import { IndicatorValue, type NoteModel, type NoteTypeFieldModel } from '../../types/memo'

type Props = { note: NoteModel; disabled?: boolean; onRefresh: () => Promise<NoteModel> }
type Row = { field: NoteTypeFieldModel; value: IndicatorValue; reason: string | null }
type Draft = { revision: string; rows: Row[] }
const options = [
  [IndicatorValue.Unreviewed, 'غير مدقق'], [IndicatorValue.Correct, 'صحيح'],
  [IndicatorValue.Incorrect, 'غير صحيح'], [IndicatorValue.Missing, 'مفقود'],
  [IndicatorValue.Unclear, 'غير واضح'], [IndicatorValue.Incomplete, 'غير مكتمل'],
  [IndicatorValue.NotApplicable, 'غير منطبق'],
] as const

export function AdminNoteIndicatorEditor({ note, disabled, onRefresh }: Props) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const [message, setMessage] = useState('')
  const lock = useRef(false)
  const stale = draft !== null && draft.revision !== note.updatedAt
  const unavailable = disabled || busy || blocked || stale || !note.updatedAt || note.status === 'DRAFT'
  const invalid = draft?.rows.some(row => row.field.isRequired && row.value === IndicatorValue.Unreviewed)
  const changed = draft?.rows.some(row => {
    const old = note.fieldValues.find(value => value.fieldId === row.field.fieldId)
    return row.value !== (old?.fieldValue ?? IndicatorValue.Unreviewed) || row.reason !== (old?.inactiveReason ?? null)
  })

  async function open() {
    if (lock.current || unavailable) return
    lock.current = true
    setBusy(true)
    setMessage('')
    try {
      const active = (await api.getNoteTypeFields(note.noteTypeId)).filter(field => field.isActive)
      const ids = new Set(active.map(field => field.fieldId))
      if (active.length > 250 || ids.size !== active.length || active.some(field => !field.fieldId || field.noteTypeId !== note.noteTypeId) ||
          new Set(note.fieldValues.map(field => field.fieldId)).size !== note.fieldValues.length) {
        throw new Error('تعريفات بنود الفحص غير صالحة أو تغيرت.')
      }
      setDraft({ revision: note.updatedAt, rows: active.map(field => {
        const old = note.fieldValues.find(value => value.fieldId === field.fieldId)
        return { field, value: old?.fieldValue ?? IndicatorValue.Unreviewed, reason: old?.inactiveReason ?? null }
      }) })
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : 'تعذر تحميل بنود الفحص.')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  async function save() {
    if (lock.current || unavailable || !draft || invalid || !changed) return
    lock.current = true
    setBusy(true)
    setMessage('')
    const fields = draft.rows.map(row => ({ fieldId: row.field.fieldId, value: encodeIndicatorValue(row.value), inactiveReason: row.reason }))
    try {
      const result = await api.editAdminNoteIndicators(note.id, draft.revision, fields)
      if (result.id !== note.id || !result.updatedAt) throw new Error('تعذر تأكيد نتيجة التعديل.')
      const current = await onRefresh()
      if (current.id !== note.id || !current.updatedAt || !fields.every(field => {
        const stored = current.fieldValues.find(value => value.fieldId === field.fieldId)
        return stored && encodeIndicatorValue(stored.fieldValue) === field.value && (stored.inactiveReason ?? null) === field.inactiveReason
      })) throw new Error('تعذر التحقق من المؤشرات المحفوظة.')
      setDraft(null)
      setMessage('تم حفظ المؤشرات الإدارية بنجاح.')
    } catch (reason) {
      setBlocked(true)
      setMessage((reason instanceof Error ? reason.message : 'تعذر تأكيد نتيجة الحفظ.') + ' حدّث المذكرة قبل إعادة المحاولة.')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  async function reload() {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    try {
      await onRefresh()
      setDraft(null)
      setBlocked(false)
      setMessage('تم تحديث بيانات المذكرة. راجع المؤشرات الحالية.')
    } catch {
      setBlocked(true)
      setMessage('تعذر تحديث بيانات المذكرة. أعد فتحها قبل أي تعديل.')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const update = (id: string, patch: Partial<Pick<Row, 'value' | 'reason'>>) =>
    setDraft(current => current && ({ ...current, rows: current.rows.map(row => row.field.fieldId === id ? { ...row, ...patch } : row) }))

  return <section aria-label="تعديل المؤشرات إدارياً" className="space-y-3 rounded-xl border border-slate-700 bg-slate-900/60 p-3">
    <p className="text-xs text-slate-400">تعديل البنود النشطة دون إعادة فتح التدقيق أو تغيير حالة الاعتماد. القيم التاريخية غير النشطة محفوظة.</p>
    {!draft ? <button type="button" disabled={unavailable} onClick={() => void open()} className="rounded-lg border border-teal-600 px-3 py-2 text-xs text-teal-200 disabled:opacity-40">تعديل المؤشرات إدارياً</button> : <>
      {draft.rows.length === 0 && <p className="text-xs text-slate-400">لا توجد بنود نشطة للتعديل.</p>}
      <fieldset disabled={unavailable} className="space-y-2">
        {draft.rows.map(row => <div key={row.field.fieldId} className="grid gap-2 rounded-lg border border-slate-700 p-2 sm:grid-cols-2">
          <label className="text-xs text-slate-300">{row.field.fieldNameAr}{row.field.isRequired ? ' *' : ''}
            <select aria-label={'التقييم الإداري — ' + row.field.fieldNameAr} value={row.value}
              onChange={event => update(row.field.fieldId, { value: Number(event.target.value) as IndicatorValue })}
              className="block w-full rounded-lg bg-slate-800 p-2">
              {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="text-xs text-slate-300">ملاحظة البند
            <input aria-label={'ملاحظة إدارية — ' + row.field.fieldNameAr} value={row.reason ?? ''}
              onChange={event => update(row.field.fieldId, { reason: event.target.value || null })}
              className="block w-full rounded-lg bg-slate-800 p-2"/>
          </label>
        </div>)}
      </fieldset>
      {invalid && <p role="alert" className="text-xs text-amber-300">يجب تقييم جميع البنود الإلزامية قبل الحفظ.</p>}
      <button type="button" disabled={unavailable || invalid || !changed} onClick={() => void save()}
        className="rounded-lg border border-teal-600 px-3 py-2 text-xs text-teal-200 disabled:opacity-40">حفظ المؤشرات الإدارية</button>
      <button type="button" disabled={busy} onClick={() => setDraft(null)} className="px-3 py-2 text-xs">إلغاء تعديل المؤشرات</button>
    </>}
    {stale && <p role="alert" className="text-xs text-amber-300">تغيرت نسخة المذكرة. حدّث البيانات قبل الحفظ.</p>}
    {message && <p role={blocked || (!draft && !message.startsWith('تم')) ? 'alert' : 'status'} className="text-xs text-slate-300">{message}</p>}
    {(blocked || stale) && <button type="button" disabled={busy} onClick={() => void reload()} className="text-xs underline">تحديث المؤشرات الإدارية</button>}
  </section>
}
