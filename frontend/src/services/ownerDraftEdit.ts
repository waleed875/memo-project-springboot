import { IndicatorValue, type NoteModel, type NoteTypeFieldModel } from '../types/memo'
import { encodeIndicatorValue } from './indicatorValues'

export function canEditOwnDraft(role: string | undefined, actorId: string | null | undefined,
  note: { createdBy?: string | null; status: unknown }) {
  return role === 'DATA_ENTRY' && Boolean(actorId) && note.createdBy === actorId &&
    (note.status === 'DRAFT' || note.status === 'RETURNED_FOR_CORRECTION')
}

export type DraftFields = Record<string, { value: IndicatorValue; reason: string | null }>
export function initialDraftFields(note: NoteModel, definitions: NoteTypeFieldModel[]): DraftFields {
  const active = definitions.filter(field => field.isActive)
  const ids = new Set(active.map(field => field.fieldId))
  const storedIds = new Set(note.fieldValues.map(field => field.fieldId))
  if (ids.size !== active.length || storedIds.size !== note.fieldValues.length
      || active.some(field => field.noteTypeId !== note.noteTypeId)
      || note.fieldValues.some(field => !ids.has(field.fieldId))) {
    throw new Error('تغيرت تعريفات بنود الفحص. يجب مراجعة البيانات الأساسية قبل التعديل لتجنب فقد القيم التاريخية.')
  }
  const values: DraftFields = {}
  for (const definition of active) {
    const existing = note.fieldValues.find(field => field.fieldId === definition.fieldId)
    values[definition.fieldId] = {
      value: existing?.fieldValue ?? IndicatorValue.Unreviewed,
      reason: existing?.inactiveReason ?? null,
    }
  }
  return values
}

export type EditableMemoDates = { noteNumber: string; writingDate: string; arrivalAt: string }
export function initialMemoDates(note: NoteModel): EditableMemoDates {
  return { noteNumber: note.noteNumber, writingDate: note.writingDate?.slice(0, 10) ?? '', arrivalAt: note.arrivalAt.slice(0, 10) }
}
export type EditableFacility = { companyId: string; factoryId: string; productionLineId: string }
export function initialFacility(note: NoteModel): EditableFacility {
  return { companyId: note.companyId, factoryId: note.factoryId ?? '', productionLineId: note.productionLineId ?? '' }
}
export function canChangeDraftType(note: NoteModel) {
  return note.status === 'DRAFT' && !note.isLoot && !note.isInvoice && !note.relatedNoteIds?.length
}

export function compatibleDraftFields(note: NoteModel, current: DraftFields, definitions: NoteTypeFieldModel[], targetTypeId: string): DraftFields {
  if (!canChangeDraftType(note)) throw new Error('تغيير النوع متاح للمسودات غير المرتبطة وغير المصنفة فقط.')
  const active = definitions.filter(field => field.isActive)
  const ids = new Set(active.map(field => field.fieldId))
  if (ids.size !== active.length || active.some(field => field.noteTypeId !== targetTypeId)
      || note.fieldValues.some(field => !ids.has(field.fieldId))
      || Object.entries(current).some(([id, value]) => !ids.has(id) && (value.value !== IndicatorValue.Unreviewed || value.reason !== null))) {
    throw new Error('لا يمكن تغيير النوع دون فقد بنود الفحص أو ملاحظاتها.')
  }
  return Object.fromEntries(active.map(field => [field.fieldId,
    current[field.fieldId] ?? { value: IndicatorValue.Unreviewed, reason: null }]))
}

export function ownerMetadata(note: NoteModel, dates = initialMemoDates(note), facility = initialFacility(note), targetTypeId = note.noteTypeId) {
  const initial = initialMemoDates(note)
  const originalFacility = initialFacility(note)
  const changeFacility = facility.companyId !== originalFacility.companyId || facility.factoryId !== originalFacility.factoryId || facility.productionLineId !== originalFacility.productionLineId
  const changeType = targetTypeId !== note.noteTypeId
  if (changeType && (!canChangeDraftType(note) || changeFacility || !targetTypeId)) throw new Error('تغيير النوع يتطلب مسودة مؤهلة ومنشأة ثابتة.')
  if (facility.companyId !== originalFacility.companyId && note.relatedNoteIds?.length) throw new Error('يجب معالجة روابط المذكرة قبل تغيير الشركة.')
  if (!facility.companyId || (!facility.factoryId && facility.productionLineId)) throw new Error('حدد الشركة والمعمل المناسب لخط الإنتاج.')
  if (!changeType && !changeFacility && dates.noteNumber === initial.noteNumber && dates.writingDate === initial.writingDate && dates.arrivalAt === initial.arrivalAt) return undefined
  const number = dates.noteNumber.trim()
  if (!number || !dates.arrivalAt) throw new Error('رقم المذكرة وتاريخ الورود مطلوبان.')
  if (dates.writingDate && dates.writingDate > dates.arrivalAt) throw new Error('تاريخ التحرير لا يمكن أن يكون بعد تاريخ الورود.')
  return {
    noteNumber: number, companyId: facility.companyId, noteTypeId: targetTypeId,
    factoryId: facility.factoryId || null, productionLineId: facility.productionLineId || null,
    ...(changeFacility ? { changeFacility: true } : {}),
    ...(changeType ? { changeType: true } : {}),
    writingDate: dates.writingDate || null, arrivalAt: dates.arrivalAt,
  }
}

export function ownerDraftBody(note: NoteModel, values: DraftFields, notes: string | null, saveAsDraft: boolean, dates?: EditableMemoDates, facility?: EditableFacility, targetTypeId?: string) {
  if (note.status !== 'DRAFT' && note.status !== 'RETURNED_FOR_CORRECTION') throw new Error('حالة المذكرة لا تسمح بالتعديل.')
  // A returned memo stays returned when saving correction progress.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?$/.test(note.updatedAt)) {
    throw new Error('نسخة المذكرة غير صالحة. أعد تحميلها قبل التعديل.')
  }
  const metadata = ownerMetadata(note, dates, facility, targetTypeId)
  return {
    ...(metadata ? { metadata } : {}),
    expectedUpdatedAt: note.updatedAt,
    notes,
    saveAsDraft,
    markAllIndicatorsCorrect: false,
    fieldValues: Object.entries(values).map(([fieldId, field]) => ({
      fieldId, value: encodeIndicatorValue(field.value), inactiveReason: field.reason,
    })),
  }
}
export type OwnerDraftBody = ReturnType<typeof ownerDraftBody>
