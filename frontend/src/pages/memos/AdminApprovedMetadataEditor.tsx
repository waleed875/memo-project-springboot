import { useRef, useState } from 'react'
import { api } from '../../services/api'
import type { FactoryModel, NoteModel, ProductionLineModel } from '../../types/memo'

type Props = { note: NoteModel; disabled?: boolean; onRefresh: () => Promise<NoteModel> }
type Values = { noteNumber: string; writingDate: string; arrivalAt: string; factoryId: string; productionLineId: string }
type Draft = { revision: string; original: Values; values: Values; factories: FactoryModel[]; lines: ProductionLineModel[] }
const valuesOf = (note: NoteModel): Values => ({
  noteNumber: note.noteNumber, writingDate: note.writingDate?.slice(0, 10) ?? '', arrivalAt: note.arrivalAt.slice(0, 10),
  factoryId: note.factoryId ?? '', productionLineId: note.productionLineId ?? '',
})

export function AdminApprovedMetadataEditor({ note, disabled, onRefresh }: Props) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const [message, setMessage] = useState('')
  const lock = useRef(false)
  const stale = draft !== null && draft.revision !== note.updatedAt
  const unavailable = disabled || busy || blocked || stale || !note.updatedAt || note.status !== 'APPROVED'
  const values = draft?.values
  const invalid = !values || !/^[0-9٠-٩۰-۹]+$/.test(values.noteNumber.trim()) ||
    !values.arrivalAt || (!!values.writingDate && values.writingDate > values.arrivalAt) ||
    (!!values.productionLineId && !values.factoryId)
  const changed = !!draft && JSON.stringify(draft.values) !== JSON.stringify(draft.original)

  async function loadLines(factoryId: string, original: Values) {
    if (!factoryId) return []
    const rows = (await api.getProductionLines(factoryId)).filter(line =>
      line.factoryId === factoryId && (line.isActive || (factoryId === original.factoryId && line.id === original.productionLineId)))
    if (factoryId === original.factoryId && original.productionLineId && !rows.some(line => line.id === original.productionLineId))
      throw new Error('خط الإنتاج السابق غير متاح. راجع البيانات الأساسية.')
    return rows
  }

  async function open() {
    if (lock.current || unavailable) return
    lock.current = true
    setBusy(true)
    setMessage('')
    try {
      const original = valuesOf(note)
      const factories = (await api.getFactories(note.companyId)).filter(factory =>
        factory.companyId === note.companyId && (factory.isActive || factory.id === original.factoryId))
      if (original.factoryId && !factories.some(factory => factory.id === original.factoryId))
        throw new Error('المعمل السابق غير متاح. راجع البيانات الأساسية.')
      const lines = await loadLines(original.factoryId, original)
      setDraft({ revision: note.updatedAt, original, values: { ...original }, factories, lines })
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : 'تعذر تحميل البيانات الأساسية.')
    } finally { lock.current = false; setBusy(false) }
  }

  function patch(change: Partial<Values>) {
    setDraft(current => current && ({ ...current, values: { ...current.values, ...change } }))
  }

  async function changeFactory(factoryId: string) {
    if (lock.current || unavailable || !draft) return
    lock.current = true
    setBusy(true)
    setMessage('')
    try {
      const lines = await loadLines(factoryId, draft.original)
      setDraft(current => current && ({ ...current, lines, values: { ...current.values, factoryId, productionLineId: '' } }))
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : 'تعذر تحميل خطوط الإنتاج. لم يتغير الاختيار.')
    } finally { lock.current = false; setBusy(false) }
  }

  async function save() {
    if (lock.current || unavailable || invalid || !changed || !draft) return
    lock.current = true
    setBusy(true)
    setMessage('')
    const requested = { ...draft.values, noteNumber: draft.values.noteNumber.trim() }
    try {
      const result = await api.editAdminApprovedMetadata(note.id, draft.revision, {
        noteNumber: requested.noteNumber, companyId: note.companyId, noteTypeId: note.noteTypeId,
        factoryId: requested.factoryId || null, productionLineId: requested.productionLineId || null,
        writingDate: requested.writingDate || null, arrivalAt: requested.arrivalAt,
      })
      if (result.id !== note.id || !result.updatedAt) throw new Error('تعذر تأكيد نتيجة التعديل.')
      const current = await onRefresh()
      if (current.id !== note.id || current.status !== 'APPROVED' || current.companyId !== note.companyId ||
          current.noteTypeId !== note.noteTypeId || JSON.stringify(valuesOf(current)) !== JSON.stringify(requested))
        throw new Error('تعذر التحقق من البيانات المحفوظة.')
      setDraft(null)
      setMessage('تم حفظ بيانات المذكرة المعتمدة بنجاح.')
    } catch (reason) {
      setBlocked(true)
      setMessage((reason instanceof Error ? reason.message : 'تعذر تأكيد نتيجة الحفظ.') + ' حدّث المذكرة قبل إعادة المحاولة.')
    } finally { lock.current = false; setBusy(false) }
  }

  async function reload() {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    try {
      await onRefresh()
      setDraft(null)
      setBlocked(false)
      setMessage('تم تحديث بيانات المذكرة. راجع البيانات الحالية.')
    } catch {
      setBlocked(true)
      setMessage('تعذر تحديث المذكرة. أعد فتحها قبل أي تعديل.')
    } finally { lock.current = false; setBusy(false) }
  }

  const inputClass = 'block w-full rounded-lg border border-slate-700 bg-slate-800 p-2 text-sm'
  return <section aria-label="تعديل بيانات المذكرة المعتمدة" className="space-y-3 rounded-xl border border-slate-700 bg-slate-900/60 p-3">
    <p className="text-xs text-slate-400">تعديل الرقم والتواريخ والمعمل وخط الإنتاج مع الحفاظ على الاعتماد. تغيير الشركة أو النوع يحتاج مساراً مستقلاً.</p>
    {!draft ? <button type="button" disabled={unavailable} onClick={() => void open()}
      className="rounded-lg border border-teal-600 px-3 py-2 text-xs text-teal-200 disabled:opacity-40">تعديل بيانات المذكرة المعتمدة</button> : <>
      <fieldset disabled={unavailable} className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs">الشركة<input className={inputClass} aria-label="الشركة الحالية" readOnly value={note.companyName}/></label>
        <label className="text-xs">النوع<input className={inputClass} aria-label="نوع المذكرة الحالي" readOnly value={note.noteTypeName}/></label>
        <label className="text-xs">رقم المذكرة<input className={inputClass} aria-label="رقم المذكرة الإداري" value={draft.values.noteNumber} onChange={e => patch({ noteNumber: e.target.value })}/></label>
        <label className="text-xs">تاريخ التحرير<input className={inputClass} aria-label="تاريخ التحرير الإداري" type="date" value={draft.values.writingDate} onChange={e => patch({ writingDate: e.target.value })}/></label>
        <label className="text-xs">تاريخ الورود<input className={inputClass} aria-label="تاريخ الورود الإداري" type="date" value={draft.values.arrivalAt} onChange={e => patch({ arrivalAt: e.target.value })}/></label>
        <label className="text-xs">المعمل<select className={inputClass} aria-label="المعمل الإداري" value={draft.values.factoryId} onChange={e => void changeFactory(e.target.value)}>
          <option value="">غير محدد</option>{draft.factories.filter(f => f.isActive || f.id === draft.values.factoryId).map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select></label>
        <label className="text-xs">خط الإنتاج<select className={inputClass} aria-label="خط الإنتاج الإداري" disabled={!draft.values.factoryId || unavailable} value={draft.values.productionLineId} onChange={e => patch({ productionLineId: e.target.value })}>
          <option value="">غير محدد</option>{draft.lines.filter(l => l.isActive || l.id === draft.values.productionLineId).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select></label>
      </fieldset>
      {invalid && <p role="alert" className="text-xs text-amber-300">تحقق من الرقم والتواريخ والمعمل وخط الإنتاج.</p>}
      <button type="button" disabled={unavailable || invalid || !changed} onClick={() => void save()}
        className="rounded-lg border border-teal-600 px-3 py-2 text-xs text-teal-200 disabled:opacity-40">حفظ البيانات الإدارية</button>
      <button type="button" disabled={busy} onClick={() => setDraft(null)} className="px-3 py-2 text-xs">إلغاء تعديل البيانات</button>
    </>}
    {stale && <p role="alert" className="text-xs text-amber-300">تغيرت نسخة المذكرة. حدّث البيانات قبل الحفظ.</p>}
    {message && <p role={blocked || !message.startsWith('تم') ? 'alert' : 'status'} className="text-xs text-slate-300">{message}</p>}
    {(blocked || stale) && <button type="button" disabled={busy} onClick={() => void reload()} className="text-xs underline">تحديث البيانات الإدارية</button>}
  </section>
}
