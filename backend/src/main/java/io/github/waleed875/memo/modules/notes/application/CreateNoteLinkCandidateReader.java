package io.github.waleed875.memo.modules.notes.application;

import java.util.List;
import java.util.UUID;

/** Bounded counterpart metadata search for a new (not yet persisted) memo. */
public interface CreateNoteLinkCandidateReader {
    default boolean transferLinksEnabled(UUID actorId) { return false; }
    List<NoteLinkSnapshotReader.Candidate> search(UUID actorId, UUID companyId,
        UUID noteTypeId, String noteNumberSearch);
}
