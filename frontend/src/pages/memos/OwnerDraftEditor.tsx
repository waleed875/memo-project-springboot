import { useEffect, useRef, useState } from 'react'
import { CreateCounterpartPicker } from './CreateCounterpartPicker'
import { CounterpartReadOnlyPreview } from './CounterpartReadOnlyPreview'
import { Modal } from '../../components/common/Modal'
import { useAuth } from '../../context/AuthContext'
import { api, ApiRequestError } from '../../services/api'
import { currentReviewCorrections } from '../../services/reviewCorrections'
import { canEditOwnDraft, initialDraftFields, ownerDraftBody, initialMemoDates, initialFacility, canChangeDraftType, compatibleDraftFields, type EditableFacility, type EditableMemoDates, type DraftFields } from '../../services/ownerDraftEdit'
import { IndicatorValue, type NoteModel, type NoteTypeFieldModel, type CompanyModel, type FactoryModel, type ProductionLineModel, type NoteTypeModel, type NoteLinkCandidateModel } from '../../types/memo'

type Props = { noteId: string; onClose: () => void; onSaved: () => void; onSavedForSource?: (noteId: string, noteNumber: string) => void }
const options = [
  [IndicatorValue.Unreviewed, 'غير مدقق'],
  [IndicatorValue.Correct, 'صحيح'],
  [IndicatorValue.Incorrect, 'غير صحيح'],
  [IndicatorValue.Missing, 'مفقود'],
  [IndicatorValue.Unclear, 'غير واضح'],
  [IndicatorValue.Incomplete, 'غير مكتمل'],
  [IndicatorValue.NotApplicable, 'غير منطبق'],
] as const

export function OwnerDraftEditor({ noteId, onClose, onSaved, onSavedForSource }: Props) {
  const { user } = useAuth()
  const [note, setNote] = useState<NoteModel | null>(null)
  const [definitions, setDefinitions] = useState<NoteTypeFieldModel[]>([])
  const [values, setValues] = useState<DraftFields>({})
  const [notes, setNotes] = useState('')
  const [attachments, setAttachments] = useState<File[]>([])
  const [linkEnabled, setLinkEnabled] = useState(false)
  const [linkDraft, setLinkDraft] = useState<{ before: string[]; desired: string[]; labels: Record<string, NoteLinkCandidateModel>; type: string } | null>(null)
  const [showLinkPicker, setShowLinkPicker] = useState(false)
  const [linkPreview, setLinkPreview] = useState<NoteLinkCandidateModel|null>(null)
  const [linkLoading, setLinkLoading] = useState(false)
  const [linkError, setLinkError] = useState('')
  const [dates, setDates] = useState<EditableMemoDates>({ noteNumber: '', writingDate: '', arrivalAt: '' })
  const [typeId, setTypeId] = useState('')
  const [typeOptions, setTypeOptions] = useState<NoteTypeModel[] | null>(null)
  const [typeLoading, setTypeLoading] = useState(false)
  const typeBusy = useRef(false)
  const [facility, setFacility] = useState<EditableFacility | null>(null)
  const editingFacility = facility !== null
  const [facilityCatalog, setFacilityCatalog] = useState<{ companies: CompanyModel[]; factories: FactoryModel[]; lines: ProductionLineModel[] } | null>(null)
  const [facilityError, setFacilityError] = useState('')
  const [facilityRetry, setFacilityRetry] = useState(0)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [reloadRequired, setReloadRequired] = useState(false)
  const [revision, setRevision] = useState(0)
  const busy = useRef(false)
  const generation = useRef(0)

  useEffect(() => {
    const request = ++generation.current
    setLoading(true)
    setNote(null)
    setAttachments([])
    setLinkEnabled(false)
    setLinkDraft(null)
    setShowLinkPicker(false)
    setLinkPreview(null)
    setLinkError('')
    setLinkLoading(false)
    setDefinitions([])
    setValues({})
    setFacility(null)
    setFacilityCatalog(null)
    setTypeId('')
    setTypeOptions(null)
    setTypeLoading(false)
    typeBusy.current = false
    setError('')
    setReloadRequired(false)
    void (async () => {
      try {
        if (user?.role !== 'DATA_ENTRY' || !user.id) throw new Error('التعديل متاح لمدخل البيانات صاحب المسودة أو المذكرة المعادة فقط.')
        const original = await api.getNote(noteId)
        if (request !== generation.current) return
        if (original.id !== noteId || !canEditOwnDraft(user.role, user.id, original)) throw new Error('لا تملك صلاحية تعديل هذه المذكرة أو أن حالتها تغيرت.')
        const catalog = await api.getNoteTypeFields(original.noteTypeId)
        if (request !== generation.current) return
        const fields = initialDraftFields(original, catalog)
        setDefinitions(catalog.filter(field => field.isActive))
        setValues(fields)
        setNotes(original.notes ?? '')
        setDates(initialMemoDates(original))
        setTypeId(original.noteTypeId)
        setNote(original)
      } catch (err) {
        if (request === generation.current) setError(err instanceof Error ? err.message : 'تعذر تحميل المذكرة.')
      } finally {
        if (request === generation.current) setLoading(false)
      }
    })()
    return () => { ++generation.current }
  }, [noteId, user?.id, user?.role, revision])

  useEffect(() => {
    if (!editingFacility) return
    let active = true
    setFacilityCatalog(null)
    setFacilityError('')
    void Promise.all([api.getCompanies(), api.getFactories(), api.getProductionLines()]).then(([companies, factories, lines]) => {
      if (active) setFacilityCatalog({
        companies: companies.filter(item => item.isActive),
        factories: factories.filter(item => item.isActive),
        lines: lines.filter(item => item.isActive),
      })
    }).catch(() => { if (active) setFacilityError('تعذر تحميل بيانات المنشأة.') })
    return () => { active = false }
  }, [editingFacility, facilityRetry, noteId])

  useEffect(() => {
    if (!note || note.isLoot || !Array.isArray(note.relatedNoteIds)) return
    let active = true
    void (async () => {
      try {
        const capability = await api.getNoteLinkCapabilities()
        if (active) setLinkEnabled(capability.transferLinksEnabled === true)
      } catch { /* Keep ordinary draft editing available without transfer capability. */ }
    })()
    return () => { active = false }
  }, [note])
  const openLinkDraft = async () => {
    if (!note || !linkEnabled || !Array.isArray(note.relatedNoteIds) || editingFacility || typeId !== note.noteTypeId || linkLoading) return
    const request = generation.current
    setLinkLoading(true)
    setLinkError('')
    try {
      const snapshot = await api.getNoteLinkSnapshot(note.id,false)
      if (request !== generation.current) return
      if (snapshot.updatedAt !== note.updatedAt) {
        setReloadRequired(true)
        throw new Error('تغيرت المذكرة. أعد تحميلها قبل تعديل الروابط.')
      }
      if (!['ENTRY','EXIT','TRANSFER'].includes(snapshot.sourceTypeCode)) throw new Error('نوع المذكرة لا يدعم الربط.')
      const before = [...note.relatedNoteIds]
      if (before.length > 100 || new Set(before).size !== before.length || snapshot.linked.some(item => !before.includes(item.noteId)))
        throw new Error('تعذر التحقق من قائمة الروابط الأصلية.')
      setLinkDraft({ before, desired: [...before], labels: Object.fromEntries(snapshot.linked.map(item => [item.noteId,item])), type: snapshot.sourceTypeCode })
    } catch (err) {
      if (request === generation.current) setLinkError(err instanceof Error ? err.message : 'تعذر تحميل الروابط.')
    } finally { if (request === generation.current) setLinkLoading(false) }
  }
  const linkOpen = linkDraft !== null
  const availableFactories = facilityCatalog?.factories.filter(item => item.companyId === facility?.companyId) ?? []
  const availableLines = facilityCatalog?.lines.filter(item => item.factoryId === facility?.factoryId) ?? []
  const validFacility = !facility || Boolean(facilityCatalog
    && facilityCatalog.companies.some(item => item.id === facility.companyId)
    && (!facility.factoryId || availableFactories.some(item => item.id === facility.factoryId))
    && (!facility.productionLineId || (facility.factoryId && availableLines.some(item => item.id === facility.productionLineId))))
  const toggleFacility = () => {
    if (!note || linkDraft || linkLoading || typeBusy.current || typeId !== note.noteTypeId) return
    setFacilityCatalog(null)
    setFacilityError('')
    setFacility(previous => previous ? null : initialFacility(note))
  }

  const loadTypes = async () => {
    if (!note || linkDraft || linkLoading || !canChangeDraftType(note) || editingFacility || typeBusy.current) return
    const request = generation.current
    typeBusy.current = true
    setTypeLoading(true)
    setError('')
    try {
      const types = await api.getNoteTypes()
      if (request === generation.current) setTypeOptions(types.filter(item => item.isActive))
    } catch {
      if (request === generation.current) setError('تعذر تحميل أنواع المذكرات. أعد المحاولة.')
    } finally {
      if (request === generation.current) { typeBusy.current = false; setTypeLoading(false) }
    }
  }
  const changeType = async (target: string) => {
    if (!note || linkDraft || linkLoading || target === typeId || editingFacility || typeBusy.current
        || !canChangeDraftType(note) || !typeOptions?.some(item => item.id === target)) return
    const request = generation.current
    typeBusy.current = true
    setTypeLoading(true)
    setError('')
    try {
      const catalog = await api.getNoteTypeFields(target)
      if (request !== generation.current) return
      const next = compatibleDraftFields(note, values, catalog, target)
      setDefinitions(catalog.filter(field => field.isActive))
      setValues(next)
      setTypeId(target)
    } catch (err) {
      if (request === generation.current) setError(err instanceof Error ? err.message : 'تعذر تحميل بنود النوع الجديد.')
    } finally {
      if (request === generation.current) { typeBusy.current = false; setTypeLoading(false) }
    }
  }

  const close = () => { if (!busy.current) onClose() }
  const reload = () => {
    if (!busy.current && window.confirm('سيتم تحميل آخر نسخة من الخادم وقد تفقد التعديلات غير المحفوظة. هل تريد المتابعة؟')) {
      setRevision(value => value + 1)
    }
  }
  const effectiveType = typeOptions?.find(item => item.id === typeId);
  const isEntry = effectiveType ? effectiveType.code === 'ENTRY' : typeId === note?.noteTypeId &&
    Boolean(note?.noteTypeName?.includes('إدخال') || note?.noteTypeName?.toLowerCase().includes('entry'));
  const save = async (saveAsDraft: boolean, openSource = false) => {
    if (busy.current || typeBusy.current || linkLoading || loading || reloadRequired || !note || note.id !== noteId ||
      !canEditOwnDraft(user?.role, user?.id, note)) return
    if (openSource && (!saveAsDraft || !isEntry || !onSavedForSource)) return
    setError('')
    if (!validFacility) { setError('حدد منشأة فعالة من القوائم المحملة أو ألغ تغيير المنشأة.'); return }
    if (attachments.length > 10 || attachments.reduce((sum, file) => sum + file.size, 0) > 10 * 1024 * 1024 ||
      attachments.some(file => !file.size || !/\.(pdf|png|jpe?g|bmp|gif|tiff?)$/i.test(file.name))) {
      setError('اختر حتى عشرة ملفات مدعومة غير فارغة بإجمالي 10 ميغابايت.')
      return
    }
    let command: ReturnType<typeof ownerDraftBody> & { expectedRelatedNoteIds?: string[]; relatedNoteIds?: string[] }
    try {
      command = ownerDraftBody(note, values, notes === (note.notes ?? '') ? (note.notes ?? null) : notes || null, saveAsDraft, dates, facility ?? undefined, typeId)
      if (linkDraft && (linkDraft.before.length !== linkDraft.desired.length || linkDraft.before.some(id => !linkDraft.desired.includes(id)))) {
        command = { ...command, expectedRelatedNoteIds: linkDraft.before, relatedNoteIds: linkDraft.desired }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'بيانات المذكرة غير صالحة.')
      return
    }
    busy.current = true
    setSaving(true)
    const request = generation.current
    try {
      if (attachments.length) await api.editOwnerDraft(note.id, command, attachments)
      else await api.editOwnerDraft(note.id, command)
      if (request === generation.current) {
        onSaved()
        onClose()
        if (openSource) onSavedForSource?.(note.id, dates.noteNumber.trim())
      }
    } catch (err) {
      if (request !== generation.current) return
      const uncertain = !(err instanceof ApiRequestError) || err.kind !== 'http' || err.status === 409 || (err.status ?? 500) >= 500
      setReloadRequired(uncertain)
      setError((err instanceof Error ? err.message : 'تعذر حفظ التعديل.') + (uncertain ? ' — تحقق من النسخة المحفوظة قبل إعادة المحاولة.' : ''))
    } finally {
      busy.current = false
      if (request === generation.current) setSaving(false)
    }
  }

  const reviewCorrections = currentReviewCorrections(note)
  const remarksByField = new Map(reviewCorrections.map(item => [item.fieldId, item]))
  const unavailableCorrections = reviewCorrections.filter(item => !definitions.some(field => field.fieldId === item.fieldId))

  return <><Modal isOpen onClose={close} title={note ? 'تعديل مذكرة التدقيق (' + note.noteNumber + ')' : 'تعديل مذكرة التدقيق'} maxWidth="4xl">
    <div className="space-y-4" dir="rtl">
      {loading && <p role="status" className="text-sm text-slate-400">جارٍ تحميل بيانات المذكرة...</p>}
      {error && <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">{error}</p>}
      {!loading && (!note || reloadRequired) && <button type="button" onClick={reload} disabled={saving} className="rounded-lg border border-slate-600 px-4 py-2 text-sm">إعادة تحميل المذكرة</button>}
      {note && !loading && <fieldset disabled={saving || reloadRequired || typeLoading} className="space-y-4 min-w-0 border-0 p-0">
        {note.status === 'RETURNED_FOR_CORRECTION' && <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-4 text-rose-200">
          <h3 className="text-sm font-bold">المذكرة معادة للتصحيح بواسطة المراجع:</h3>
          <p className="mt-2 whitespace-pre-wrap text-sm">{note.returnReason || 'لا يوجد سبب مفصل مسجل.'}</p>
          <p className="mt-2 text-xs">يمكنك حفظ التصحيحات مؤقتاً مع بقاء حالة الإرجاع وملاحظة المدقق، ثم إعادة إرسال المذكرة بعد إتمام التصحيح.</p>
          {reviewCorrections.length > 0 && <p className="mt-2 text-xs font-bold">عدد البنود المطلوب تصحيحها: {reviewCorrections.length}</p>}
          {unavailableCorrections.length > 0 && <div className="mt-3 space-y-2 border-t border-rose-500/30 pt-3">
            <p className="text-xs font-bold">بنود طلب المدقق تصحيحها ولم تعد متاحة في التعريفات الحالية:</p>
            {unavailableCorrections.map(item => <div key={item.fieldId} className="text-xs">
              <p className="font-semibold">{item.fieldName}</p>
              <p className="whitespace-pre-wrap">{item.remark}</p>
            </div>)}
          </div>}
        </div>}
        <p className="rounded-lg border border-slate-700 p-3 text-xs text-slate-400">يمكن تعديل الرقم والتواريخ والنص وبنود الفحص، وتغيير المنشأة بعد التحقق من العلاقات. يمكن تغيير النوع في المسودة المؤهلة فقط دون فقد بنود محفوظة. يمكن إضافة مرفقات جديدة مع حفظ التعديلات دون حذف المرفقات السابقة. تبقى الروابط دون تغيير ما لم تفتح محرر الروابط وتعدلها صراحةً.</p>
        <p className="rounded-lg border app-border app-surface p-3 text-xs app-text-muted">عند تفعيل أنواع المقابل، يلزم وجود مقابل صحيح لمذكرة الإدخال قبل إرسالها أو إعادة إرسالها للتدقيق. إذا لم تكن لها مذكرة مقابلة، احفظ التعديلات مؤقتاً وحدد نوع المقابل من نافذة المصدر، ثم أعد الإرسال.</p>
        <section className="space-y-2 rounded-xl border border-slate-800 p-3">
          <label className="block text-xs font-semibold text-slate-200">إضافة مرفقات للتصحيح
            <input type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.bmp,.gif,.tif,.tiff" className="mt-2 block w-full text-xs"
              onChange={event => { const selected = Array.from(event.target.files ?? []); setAttachments(prev => [...prev, ...selected]); event.target.value = '' }} />
          </label>
          <p className="text-xs text-slate-400">حتى عشرة ملفات بإجمالي 10 ميغابايت. تحفظ جميعاً دون حذف الملفات السابقة؛ آخر ملف يصبح المرفق الأساسي.</p>
          {attachments.map((file, index) => <div key={index} className="flex items-center gap-2 text-xs">
            <span className="break-all">{file.name}</span>
            <button type="button" onClick={() => setAttachments(prev => prev.filter((_, i) => i !== index))} className="text-rose-300">إلغاء المرفق</button>
          </div>)}
        </section>
        <dl className="grid grid-cols-2 gap-3 rounded-xl border border-slate-800 bg-slate-800/40 p-4 text-xs md:grid-cols-3">
          {[
            ['الشركة', note.companyName], ['نوع المذكرة', typeOptions?.find(item => item.id === typeId)?.nameAr ?? note.noteTypeName],
            ['المعمل', note.factoryName], ['خط الإنتاج', note.productionLineName],
          ].map(([label, value]) => <div key={label}><dt className="text-slate-400">{label}</dt><dd className="mt-1 font-semibold text-slate-200">{value || '—'}</dd></div>)}
        </dl>
        {linkEnabled && <section className="space-y-2 rounded-xl border border-teal-500/30 p-3">
          {!linkDraft ? <button type="button" disabled={linkLoading || editingFacility || typeId !== note.noteTypeId} onClick={() => void openLinkDraft()} className="rounded-lg border border-teal-500/40 px-3 py-2 text-xs text-teal-300">تعديل روابط المذكرة</button> : <>
            <h3 className="text-sm font-semibold text-teal-300">المذكرات المقابلة</h3>
            <p className="text-xs text-slate-400">تُحفظ الروابط مع التصحيحات. لا تُحذف الروابط السابقة إلا إذا أزلتها صراحةً.</p>
            {linkDraft.desired.map(id => <div key={id} className="flex items-center gap-2 text-xs">
              <span>{linkDraft.labels[id] ? linkDraft.labels[id].noteNumber + ' (' + linkDraft.labels[id].noteTypeName + ')' : 'رابط محفوظ ' + id.slice(0,8)}</span>
              {linkDraft.labels[id]&&<button type="button" className="central-btn" onClick={()=>setLinkPreview(linkDraft.labels[id])}>معاينة</button>}
              <button type="button" aria-label={'إلغاء ربط ' + id} onClick={() => setLinkDraft(prev => prev && ({ ...prev, desired: prev.desired.filter(item => item !== id) }))} className="text-rose-300">إزالة</button>
            </div>)}
            <button type="button" className="btn-primary rounded-lg px-3 py-2 text-xs" disabled={linkDraft.desired.length >= (linkDraft.type==='EXIT'?1:100)} onClick={()=>setShowLinkPicker(true)}>اختيار المذكرات المقابلة</button>
            <button type="button" onClick={() => { setLinkDraft(null); setLinkPreview(null); setLinkError('') }} className="text-xs text-teal-300 underline">إلغاء تعديلات الروابط</button>
            {linkPreview&&<CounterpartReadOnlyPreview candidate={linkPreview} onClose={()=>setLinkPreview(null)}/>}
          </>}
          {linkLoading && <p role="status" className="text-xs text-slate-400">جارٍ تحميل الروابط...</p>}
          {linkError && <p role="alert" className="text-xs text-rose-300">{linkError}</p>}
        </section>}
        {canChangeDraftType(note) && <div className="space-y-2 rounded-xl border border-slate-800 p-3">
          <p className="text-xs text-slate-400">تغيير النوع متاح إذا بقيت جميع البنود المحفوظة متوافقة. البنود الجديدة غير مدققة افتراضياً.</p>
          {!typeOptions ? <button type="button" disabled={editingFacility || linkOpen || linkLoading} onClick={() => void loadTypes()} className="rounded-lg border border-slate-600 px-3 py-2 text-xs">تغيير نوع المذكرة</button> :
            <label className="block text-xs font-semibold text-slate-300">نوع المذكرة الجديد
              <select value={typeId} disabled={editingFacility || linkOpen || linkLoading} onChange={event => void changeType(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 p-2">
                {!typeOptions.some(item => item.id === typeId) && <option value={typeId} disabled>{note.noteTypeName}</option>}
                {typeOptions.map(item => <option key={item.id} value={item.id}>{item.nameAr}</option>)}
              </select>
            </label>}
          {typeLoading && <p role="status" className="text-xs text-slate-400">جارٍ تحميل النوع وبنود الفحص...</p>}
        </div>}
        <div className="space-y-3 rounded-xl border border-slate-800 p-3">
          <button type="button" disabled={typeId !== note.noteTypeId || linkOpen || linkLoading} onClick={toggleFacility} className="rounded-lg border border-slate-600 px-3 py-2 text-xs font-semibold">{editingFacility ? 'إلغاء تغيير المنشأة' : 'تغيير الشركة والمعمل والخط'}</button>
          {editingFacility && facilityError && <div role="alert" className="text-xs text-rose-300">{facilityError} <button type="button" onClick={() => setFacilityRetry(value => value + 1)} className="underline">إعادة تحميل المنشآت</button></div>}
          {editingFacility && !facilityCatalog && !facilityError && <p role="status" className="text-xs text-slate-400">جارٍ تحميل المنشآت...</p>}
          {facility && facilityCatalog && <div className="grid gap-3 sm:grid-cols-3">
            <label className="block text-xs font-semibold text-slate-300">الشركة الجديدة
              <select value={facility.companyId} disabled={Boolean(note.relatedNoteIds?.length)} onChange={event => setFacility({ companyId: event.target.value, factoryId: '', productionLineId: '' })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 p-2">
                <option value="">اختر الشركة</option>
                {facilityCatalog.companies.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label className="block text-xs font-semibold text-slate-300">المعمل الجديد
              <select value={facility.factoryId} disabled={!facility.companyId} onChange={event => setFacility({ ...facility, factoryId: event.target.value, productionLineId: '' })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 p-2">
                <option value="">غير محدد</option>
                {availableFactories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label className="block text-xs font-semibold text-slate-300">خط الإنتاج الجديد
              <select value={facility.productionLineId} disabled={!facility.factoryId} onChange={event => setFacility({ ...facility, productionLineId: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 p-2">
                <option value="">غير محدد</option>
                {availableLines.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            {Boolean(note.relatedNoteIds?.length) && <p className="text-xs text-amber-300 sm:col-span-3">يجب معالجة الروابط قبل تغيير الشركة. يتحقق الخادم أيضاً من المصادر.</p>}
            {!validFacility && <p role="alert" className="text-xs text-amber-300 sm:col-span-3">المنشأة الحالية غير فعالة أو غير متاحة. اختر منشأة فعالة أو ألغ التغيير.</p>}
          </div>}
        </div>
        <div className="grid gap-3 rounded-xl border border-slate-800 bg-slate-800/40 p-4 sm:grid-cols-3">
          <label className="block text-xs font-semibold text-slate-300">رقم المذكرة
            <input value={dates.noteNumber} onChange={event => setDates(previous => ({ ...previous, noteNumber: event.target.value }))} inputMode="numeric" className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 p-2 text-sm"/>
          </label>
          <label className="block text-xs font-semibold text-slate-300">تاريخ التحرير
            <input type="date" value={dates.writingDate} onChange={event => setDates(previous => ({ ...previous, writingDate: event.target.value }))} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 p-2 text-sm"/>
          </label>
          <label className="block text-xs font-semibold text-slate-300">تاريخ الورود
            <input type="date" value={dates.arrivalAt} onChange={event => setDates(previous => ({ ...previous, arrivalAt: event.target.value }))} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 p-2 text-sm"/>
          </label>
        </div>
        <label className="block text-xs font-semibold text-slate-300">ملاحظات المذكرة
          <textarea value={notes} onChange={event => setNotes(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 p-3 text-sm" rows={3}/>
        </label>
        <h3 className="text-sm font-bold text-slate-200">بنود الفحص</h3>
        {definitions.length === 0 && <p className="text-xs text-slate-400">لا توجد بنود فحص فعالة لهذا النوع.</p>}
        {definitions.map(field => <div key={field.fieldId} className={`space-y-2 rounded-lg border p-3 ${remarksByField.has(field.fieldId) ? 'border-rose-500/60 bg-rose-950/30' : 'border-slate-700 bg-slate-800/60'}`}>
          <label className="block text-xs font-semibold text-slate-200">{field.fieldNameAr}{field.isRequired ? ' *' : ''}
            <select value={values[field.fieldId].value} onChange={event => setValues(previous => ({
              ...previous, [field.fieldId]: { ...previous[field.fieldId], value: Number(event.target.value) as IndicatorValue },
            }))} className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm">
              {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          {remarksByField.has(field.fieldId) && <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-xs text-rose-200">
            <p className="font-bold">مطلوب التصحيح — ملاحظة المدقق</p>
            <p className="mt-1 whitespace-pre-wrap">{remarksByField.get(field.fieldId)?.remark}</p>
          </div>}
          <label className="block text-xs text-slate-400">ملاحظة البند — {field.fieldNameAr}
            <input value={values[field.fieldId].reason ?? ''} onChange={event => setValues(previous => ({
              ...previous, [field.fieldId]: { ...previous[field.fieldId], reason: event.target.value || null },
            }))} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm"/>
          </label>
        </div>)}
        <div className="flex flex-wrap justify-end gap-3 border-t border-slate-800 pt-4">
          <button type="button" onClick={close} className="rounded-lg border border-slate-700 px-4 py-2 text-sm">إلغاء</button>
          <button type="button" onClick={() => void save(true)} disabled={!validFacility} className="rounded-lg bg-slate-700 px-4 py-2 text-sm font-semibold">{note.status === 'RETURNED_FOR_CORRECTION' ? 'حفظ التصحيحات مؤقتاً' : 'حفظ كمسودة'}</button>
          {isEntry && onSavedForSource && <button type="button" onClick={() => void save(true, true)} disabled={!validFacility || linkLoading} className="rounded-lg border border-teal-500/40 px-4 py-2 text-sm font-semibold text-teal-300">حفظ مؤقت وتحديد المقابل</button>}
          <button type="button" onClick={() => void save(false)} disabled={!validFacility} className="rounded-lg bg-teal-600 px-5 py-2 text-sm font-semibold text-white">{saving ? 'جارٍ الحفظ...' : 'إرسال للمراجعة'}</button>
        </div>
      </fieldset>}
    </div>
  </Modal>
    {showLinkPicker && note && linkDraft && <CreateCounterpartPicker companyId={note.companyId} noteTypeId={note.noteTypeId} companyName={note.companyName}
      multi={linkDraft.type!=='EXIT'} transferEnabled={linkEnabled} initial={[]} excludedIds={[note.id,...linkDraft.desired]} maxSelected={Math.max(0,(linkDraft.type==='EXIT'?1:100)-linkDraft.desired.length)}
      onClose={()=>setShowLinkPicker(false)} onApply={items=>{setLinkDraft(prev=>prev&&({...prev,desired:[...new Set([...prev.desired,...items.map(item=>item.noteId)])],labels:{...prev.labels,...Object.fromEntries(items.map(item=>[item.noteId,item]))}}));setShowLinkPicker(false);}}/>}
  </>
}
