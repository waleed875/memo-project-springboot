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
  if (ids.size !== active.length || note.fieldValues.some(field => !ids.has(field.fieldId))) {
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

export function ownerDraftBody(note: NoteModel, values: DraftFields, notes: string | null, saveAsDraft: boolean) {
  if (note.status !== 'DRAFT' && note.status !== 'RETURNED_FOR_CORRECTION') throw new Error('حالة المذكرة لا تسمح بالتعديل.')
  // The existing draft command clears return_reason even for saveAsDraft.
  // Until the return workflow is extended, only resubmit a returned memo.
  if (note.status === 'RETURNED_FOR_CORRECTION' && saveAsDraft) throw new Error('أعد إرسال المذكرة المعادة بعد التصحيح للحفاظ على سياق الإرجاع حتى الإرسال.')
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?$/.test(note.updatedAt)) {
    throw new Error('نسخة المذكرة غير صالحة. أعد تحميلها قبل التعديل.')
  }
  return {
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
