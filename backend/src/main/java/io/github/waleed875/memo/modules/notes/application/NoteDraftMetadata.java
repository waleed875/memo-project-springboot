package io.github.waleed875.memo.modules.notes.application;

import java.time.LocalDate;
import java.util.UUID;

/**
 * Optional complete metadata replacement for an owner's DRAFT/RETURNED memo.
 * No workflow status, review, source, LOOT or invoice flags are client-controlled.
 * A null patch in NoteDraftEditCommand preserves all existing metadata.
 */
public record NoteDraftMetadata(
    String noteNumber,
    UUID companyId,
    UUID noteTypeId,
    UUID factoryId,
    UUID productionLineId,
    LocalDate writingDate,
    LocalDate arrivalAt,
    boolean preserveCatalogIdentity,
    boolean preserveNoteType,
    boolean compatibleTypeChangeOnly
) {
    public NoteDraftMetadata(String noteNumber, UUID companyId, UUID noteTypeId,
                             UUID factoryId, UUID productionLineId,
                             LocalDate writingDate, LocalDate arrivalAt,
                             boolean preserveCatalogIdentity, boolean preserveNoteType) {
        this(noteNumber, companyId, noteTypeId, factoryId, productionLineId,
            writingDate, arrivalAt, preserveCatalogIdentity, preserveNoteType, false);
    }
    public NoteDraftMetadata(String noteNumber, UUID companyId, UUID noteTypeId,
                             UUID factoryId, UUID productionLineId,
                             LocalDate writingDate, LocalDate arrivalAt,
                             boolean preserveCatalogIdentity) {
        this(noteNumber, companyId, noteTypeId, factoryId, productionLineId,
            writingDate, arrivalAt, preserveCatalogIdentity, preserveCatalogIdentity);
    }
    public NoteDraftMetadata(String noteNumber, UUID companyId, UUID noteTypeId,
                             UUID factoryId, UUID productionLineId,
                             LocalDate writingDate, LocalDate arrivalAt) {
        this(noteNumber, companyId, noteTypeId, factoryId, productionLineId,
            writingDate, arrivalAt, false);
    }
}
