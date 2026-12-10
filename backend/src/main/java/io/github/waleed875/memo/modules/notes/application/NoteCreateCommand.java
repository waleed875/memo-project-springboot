package io.github.waleed875.memo.modules.notes.application;

import io.github.waleed875.memo.modules.notes.domain.NoteSaveCandidate;
import io.github.waleed875.memo.modules.notes.domain.NoteAttachment;
import java.util.List;
import java.util.UUID;

/**
 * Restricted internal create: optional ordered attachments plus pre-existing
 * opposite-type note links. No legacy write HTTP route is enabled here.
 */
public record NoteCreateCommand(
    UUID operationId,
    UUID noteId,
    NoteSaveCandidate candidate,
    String notes,
    NoteAttachment attachment,
    List<UUID> relatedNoteIds,
    NoteDuplicateResolution resolution,
    boolean isLoot,
    boolean isInvoice,
    List<NoteAttachment> additionalAttachments,
    AlternativeCounterpart alternativeCounterpart
) {
    public NoteCreateCommand {
        additionalAttachments = additionalAttachments == null ? List.of() : List.copyOf(additionalAttachments);
        if (attachment == null && !additionalAttachments.isEmpty())
            throw new io.github.waleed875.memo.modules.notes.domain.NoteSaveValidationException("المرفق الأساسي مطلوب عند إرسال عدة مرفقات.");
        relatedNoteIds = relatedNoteIds == null ? List.of() : List.copyOf(relatedNoteIds);
    }

    /** Selected catalog identity and revision, never a client-provided label. */
    public record AlternativeCounterpart(UUID id, long revision) {}

    public NoteCreateCommand(UUID operationId, UUID noteId, NoteSaveCandidate candidate,
        String notes, NoteAttachment attachment, List<UUID> relatedNoteIds,
        NoteDuplicateResolution resolution, boolean isLoot, boolean isInvoice,
        List<NoteAttachment> additionalAttachments) {
        this(operationId, noteId, candidate, notes, attachment, relatedNoteIds, resolution,
            isLoot, isInvoice, additionalAttachments, null);
    }

    /** Additional files precede the primary (last selected) file. */
    public List<NoteAttachment> attachments() {
        if (attachment == null) return List.of();
        var ordered = new java.util.ArrayList<>(additionalAttachments);
        ordered.add(attachment);
        return List.copyOf(ordered);
    }

    public NoteCreateCommand(UUID operationId, UUID noteId, NoteSaveCandidate candidate,
        String notes, NoteAttachment attachment, List<UUID> relatedNoteIds,
        NoteDuplicateResolution resolution, boolean isLoot, boolean isInvoice) {
        this(operationId, noteId, candidate, notes, attachment, relatedNoteIds, resolution,
            isLoot, isInvoice, List.of());
    }

    /** Existing seven-argument commands retain their original fingerprint and behavior. */
    public NoteCreateCommand(UUID operationId, UUID noteId, NoteSaveCandidate candidate,
        String notes, NoteAttachment attachment, List<UUID> relatedNoteIds, NoteDuplicateResolution resolution) {
        this(operationId, noteId, candidate, notes, attachment, relatedNoteIds, resolution, false, false);
    }

    /** Existing six-argument commands keep identical default semantics. */
    public NoteCreateCommand(
        UUID operationId, UUID noteId, NoteSaveCandidate candidate, String notes,
        NoteAttachment attachment, List<UUID> relatedNoteIds
    ) {
        this(operationId, noteId, candidate, notes, attachment, relatedNoteIds, null);
    }

    /** Backward-compatible original four-argument command. */
    public NoteCreateCommand(
        UUID operationId, UUID noteId, NoteSaveCandidate candidate, String notes
    ) {
        this(operationId, noteId, candidate, notes, null, List.of(), null);
    }
}
