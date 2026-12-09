import type { NoteModel } from '../types/memo'
import { encodeIndicatorValue } from './indicatorValues'

export type CompanyDuplicateResolution = { classification: 'COMPANY_DUPLICATE_NUMBER'; matchedNoteId: string }

export type BasicCreateInput = {
  note: NoteModel
  saveAsDraft: boolean
  selectedFileCount: number
  selectedFiles?: readonly File[]
  duplicateDetected: boolean
  alternativeCounterpart?: { id: string; revision: number } | null
  duplicateResolution?: CompanyDuplicateResolution | null
}

// The supported subset is intentionally explicit. No legacy metadata,
// actor, timestamps, approval or source metadata cross this boundary.
// The ordered immutable Files are sent separately, never inside JSON.
export function basicCreateBody(input: BasicCreateInput) {
  const { note } = input
  if (note.attachmentFileName || note.attachmentContentType || note.imagePath || note.filePath) {
    throw new Error('حفظ المرفقات غير متاح بعد في هذا المسار. أزل المرفقات قبل الحفظ أو احتفظ بالبيانات حتى يكتمل دعمها.')
  }
  const files = input.selectedFiles ?? []
  if (input.selectedFileCount !== files.length || files.length > 10) {
    throw new Error('تحقق من المرفقات المحددة. الحد الأقصى عشرة مرفقات.')
  }
  if (files.length === 0) throw new Error('يجب إرفاق صورة أو ملف PDF واحد على الأقل لحفظ المذكرة الجديدة.')
  if (files.some(file => !file.size || !/\.(pdf|png|jpe?g|bmp|gif|tiff?)$/i.test(file.name))) {
    throw new Error('المرفق غير مدعوم أو فارغ.')
  }
  if (files.reduce((total, file) => total + file.size, 0) > 10 * 1024 * 1024) {
    throw new Error('إجمالي حجم المرفقات يتجاوز 10 ميغابايت.')
  }
  if (note.duplicateReason) throw new Error('حفظ ملاحظة التكرار غير متاح بعد في هذا المسار.')
  const related = [...(note.relatedNoteIds ?? [])]
  if (related.length > 100 || new Set(related).size !== related.length || related.some(id => !id.trim())) {
    throw new Error('قائمة المذكرات المرتبطة غير صالحة.')
  }
  if (note.isLoot && related.length) throw new Error('لا يمكن ربط مذكرة الغنائم بمذكرة أخرى.')
  if (note.isLoot && note.isInvoice) throw new Error('لا يمكن جمع تصنيفي الغنائم والفواتير في مذكرة واحدة.')
  const alternative = input.alternativeCounterpart
  if (alternative && (!alternative.id.trim() || !Number.isSafeInteger(alternative.revision) ||
    alternative.revision < 1 || related.length || note.isLoot || note.isInvoice)) {
    throw new Error('لا يمكن جمع نوع مقابل بديل مع روابط المذكرات أو الغنائم أو الفواتير.')
  }
  const resolution = input.duplicateResolution ?? null
  if (resolution && (resolution.classification !== 'COMPANY_DUPLICATE_NUMBER' || !resolution.matchedNoteId.trim())) {
    throw new Error('قرار التكرار غير صالح.')
  }
  if (input.duplicateDetected && !resolution) throw new Error('يوجد رقم مكرر. اختر تصنيف التكرار والمذكرة المطابقة قبل الحفظ.')
  return {
    candidate: {
      noteNumber: note.noteNumber,
      companyId: note.companyId,
      noteTypeId: note.noteTypeId,
      factoryId: note.factoryId || null,
      productionLineId: note.productionLineId || null,
      writingDate: note.writingDate || null,
      arrivalAt: note.arrivalAt,
      saveAsDraft: input.saveAsDraft,
      markAllIndicatorsCorrect: false,
      fieldValues: note.fieldValues.map(field => ({
        fieldId: field.fieldId,
        value: encodeIndicatorValue(field.fieldValue),
        inactiveReason: field.inactiveReason ?? null,
      })),
    },
    notes: note.notes ?? null,
    relatedNoteIds: related,
    duplicateResolution: resolution,
    ...(alternative ? { alternativeCounterpart: { id: alternative.id, revision: alternative.revision } } : {}),
    ...(note.isLoot ? { isLoot: true } : {}),
    ...(note.isInvoice ? { isInvoice: true } : {}),
  }
}

function newUuid(): string {
  // LAN deployments may use ordinary HTTP, where randomUUID is unavailable.
  // getRandomValues still provides cryptographically strong random bytes.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

export type BasicCreateAttempt = {
  fingerprint: string
  attachments: readonly File[]
  command: ReturnType<typeof basicCreateBody> & { operationId: string; noteId: string }
}

export function prepareBasicCreate(input: BasicCreateInput, previous: BasicCreateAttempt | null): BasicCreateAttempt {
  // A successful prior write may itself appear in the duplicate lookup.
  // Only retry the exact original command in that case; server checks remain authoritative.
  const body = basicCreateBody({ ...input, duplicateDetected: previous ? false : input.duplicateDetected })
  const fingerprint = JSON.stringify(body)
  const attachments = input.selectedFiles ?? []
  if (previous) {
    if (previous.fingerprint !== fingerprint || previous.attachments.length !== attachments.length || previous.attachments.some((file, index) => file !== attachments[index])) {
      throw new Error('نتيجة الحفظ السابق غير مؤكدة. أعد المحاولة بالبيانات نفسها، أو تحقق من سجل المذكرات قبل بدء عملية جديدة.')
    }
    return previous
  }
  return { fingerprint, attachments: Object.freeze([...attachments]), command: { operationId: newUuid(), noteId: newUuid(), ...body } }
}
