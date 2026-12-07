package io.github.waleed875.memo.modules.notes.application;

import io.github.waleed875.memo.modules.notes.domain.ReviewCorrectionRequest;
import java.time.LocalDateTime;
import java.util.UUID;

/** Storage port for transactional review state changes. */
public interface NoteReviewTransitionRepository {
    void start(UUID noteId, UUID actorId, LocalDateTime expectedUpdatedAt);
    void returnForCorrection(UUID noteId, UUID actorId, String reason, LocalDateTime expectedUpdatedAt);
    /** Optional structured return capability; older adapters fail closed. */
    default void returnWithFieldCorrections(UUID noteId, UUID actorId,
        ReviewCorrectionRequest correction, LocalDateTime expectedUpdatedAt) {
        if (!correction.fields().isEmpty()) {
            throw new NoteReviewConflict("حفظ ملاحظات بنود التصحيح غير متاح.");
        }
        returnForCorrection(noteId, actorId, correction.reason(), expectedUpdatedAt);
    }
    void release(UUID noteId, UUID actorId, String reason);
    void approve(UUID noteId, UUID actorId, LocalDateTime expectedUpdatedAt);
}
