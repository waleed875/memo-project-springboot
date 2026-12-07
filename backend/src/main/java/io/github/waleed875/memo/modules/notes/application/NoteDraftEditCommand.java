package io.github.waleed875.memo.modules.notes.application;

import io.github.waleed875.memo.modules.notes.domain.IndicatorValue;
import io.github.waleed875.memo.modules.notes.domain.NoteAttachment;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;

/**
 * Restricted owner edit. Null attachment preserves existing media.
 * Null expected+desired link lists preserve existing links; explicit empty
 * desired list with explicit prior snapshot clears links.
 * Optional metadata change is limited to owner-editable identifiers and dates.
 * Source, LOOT, invoice and workflow overrides remain prohibited.
 */
public record NoteDraftEditCommand(
    UUID noteId,
    LocalDateTime expectedUpdatedAt,
    String notes,
    boolean saveAsDraft,
    boolean markAllIndicatorsCorrect,
    List<IndicatorInput> fieldValues,
    NoteAttachment attachment,
    List<UUID> expectedRelatedNoteIds,
    List<UUID> relatedNoteIds,
    NoteDraftMetadata metadata,
    List<NoteAttachment> additionalAttachments
) {
    public NoteDraftEditCommand {
        additionalAttachments = additionalAttachments == null ? List.of() : List.copyOf(additionalAttachments);
        if (attachment == null && !additionalAttachments.isEmpty())
            throw new io.github.waleed875.memo.modules.notes.domain.NoteSaveValidationException("المرفق الأساسي مطلوب عند إرسال عدة مرفقات.");
        fieldValues = fieldValues == null ? null : List.copyOf(fieldValues);
        expectedRelatedNoteIds = expectedRelatedNoteIds == null ? null
            : Collections.unmodifiableList(new ArrayList<>(expectedRelatedNoteIds));
        relatedNoteIds = relatedNoteIds == null ? null
            : Collections.unmodifiableList(new ArrayList<>(relatedNoteIds));
    }

    public List<NoteAttachment> attachments() {
        if (attachment == null) return List.of();
        var ordered = new ArrayList<>(additionalAttachments);
        ordered.add(attachment);
        return List.copyOf(ordered);
    }

    /** Preserve existing command constructor and no-file behavior. */
    public NoteDraftEditCommand(UUID noteId, LocalDateTime expectedUpdatedAt, String notes,
        boolean saveAsDraft, boolean markAllIndicatorsCorrect, List<IndicatorInput> fieldValues,
        NoteAttachment attachment, List<UUID> expectedRelatedNoteIds, List<UUID> relatedNoteIds,
        NoteDraftMetadata metadata) {
        this(noteId, expectedUpdatedAt, notes, saveAsDraft, markAllIndicatorsCorrect, fieldValues,
            attachment, expectedRelatedNoteIds, relatedNoteIds, metadata, List.of());
    }

    /** Existing internal six-argument commands remain source-compatible. */
    public NoteDraftEditCommand(
        UUID noteId, LocalDateTime expectedUpdatedAt, String notes,
        boolean saveAsDraft, boolean markAllIndicatorsCorrect, List<IndicatorInput> fieldValues
    ) {
        this(noteId, expectedUpdatedAt, notes, saveAsDraft,
            markAllIndicatorsCorrect, fieldValues, null, null, null, null);
    }

    /** Previous nine-argument command remains source compatible. */
    public NoteDraftEditCommand(
        UUID noteId, LocalDateTime expectedUpdatedAt, String notes,
        boolean saveAsDraft, boolean markAllIndicatorsCorrect,
        List<IndicatorInput> fieldValues, NoteAttachment attachment,
        List<UUID> expectedRelatedNoteIds, List<UUID> relatedNoteIds
    ) {
        this(noteId, expectedUpdatedAt, notes, saveAsDraft,
            markAllIndicatorsCorrect, fieldValues, attachment,
            expectedRelatedNoteIds, relatedNoteIds, null);
    }

    public boolean synchronizesLinks() {
        return expectedRelatedNoteIds != null && relatedNoteIds != null;
    }

    public record IndicatorInput(UUID fieldId, IndicatorValue value, String inactiveReason) {}
}
