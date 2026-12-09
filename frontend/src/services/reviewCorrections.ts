import type { NoteModel, ReviewFieldCorrectionModel } from '../types/memo'

/**
 * The server returns history newest-first. A temporary correction save may
 * add a newer SAVE_DRAFT event without closing the return cycle.
 * Never fall back to an older return with remarks when the latest return
 * was general-reason-only. Completed/resubmitted memos have no active marks.
 */
export function currentReviewCorrections(note: NoteModel | null): ReviewFieldCorrectionModel[] {
  if (note?.status !== 'RETURNED_FOR_CORRECTION') return []
  const latest = note.reviewHistory?.find(event => event.action === 'RETURN_FOR_CORRECTION')
  return latest?.fieldCorrections ?? []
}

// Initial controlled choices for new returns. Persist the selected Arabic text
// in the established review history contract; never rewrite historical reasons.
export const RETURN_CORRECTION_REASONS = [
  'بيانات غير صحيحة',
  'بيانات ناقصة',
  'المرفق غير واضح',
  'المرفق غير مطابق للمذكرة',
  'خطأ في التاريخ',
  'خطأ في رقم المذكرة',
  'خطأ في ربط المذكرة',
  'خطأ في مؤشرات التدقيق',
  'خطأ في الوزن',
  'خطأ في الكمية',
  'البند غير موجود',
  'البند غير مكتمل',
] as const

export function isReturnCorrectionReason(reason: string): boolean {
  return RETURN_CORRECTION_REASONS.some(value => value === reason)
}
