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
