package io.github.waleed875.memo.modules.notes.application;

import java.util.List;
import java.time.LocalDate;
import io.github.waleed875.memo.modules.notes.domain.NoteStatus;
import java.util.UUID;

/** Bounded counterpart metadata search for a new (not yet persisted) memo. */
public interface CreateNoteLinkCandidateReader {
    record Filters(String number, String targetType, UUID factoryId, NoteStatus status, LocalDate from, LocalDate to) {}
    record Page(List<NoteLinkSnapshotReader.Candidate> items, int page, int pageSize, boolean hasMore) {}
    Page page(UUID actorId, UUID companyId, UUID noteTypeId, Filters filters, int page, int pageSize);
    default boolean transferLinksEnabled(UUID actorId) { return false; }
    List<NoteLinkSnapshotReader.Candidate> search(UUID actorId, UUID companyId,
        UUID noteTypeId, String noteNumberSearch);
}
