package io.github.waleed875.memo.modules.notes.application;

import io.github.waleed875.memo.modules.notes.domain.NoteStatus;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** Read projection for the link editor; no file contents or unrelated notes. */
public interface NoteLinkSnapshotReader {
    Optional<Snapshot> find(UUID noteId, UUID actorId);
    default Optional<Snapshot> find(UUID noteId, UUID actorId, boolean includeCandidates) { return find(noteId,actorId); }
    default Optional<CandidatePage> page(UUID noteId, UUID actorId, String search, String type, String status, int page, int pageSize) { return Optional.empty(); }
    record CandidatePage(List<Candidate> items, int page, int pageSize, boolean hasMore) {
        public CandidatePage { items=List.copyOf(items); }
    }

    record Snapshot(LocalDateTime updatedAt, String sourceTypeCode, boolean canChange,
                    List<Candidate> linked, List<Candidate> candidates) {
        public Snapshot {
            linked = List.copyOf(linked);
            candidates = List.copyOf(candidates);
        }
    }

    record Candidate(UUID noteId, String noteNumber, String companyName,
                     String noteTypeName, String factoryName, String productionLineName,
                     LocalDate writingDate, LocalDate arrivalAt, NoteStatus status,
                     boolean isLinked, boolean isInvoice) {}
}
