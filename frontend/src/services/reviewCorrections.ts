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
