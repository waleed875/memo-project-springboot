package io.github.waleed875.memo.modules.notes.application;

import java.time.LocalDateTime;
import java.util.UUID;

/** Transactional storage port; deletion + primary sync + audit are atomic. */
public interface AdminNoteAttachmentDeleteRepository {
    DeleteResult delete(
        UUID noteId, UUID attachmentId, LocalDateTime expectedUpdatedAt, UUID actorId
    );

    default DeleteResult deleteOwned(UUID noteId, UUID attachmentId, LocalDateTime revision, UUID actorId) {
        throw new io.github.waleed875.memo.modules.masterdata.application.MasterDataForbiddenException();
    }

    record DeleteResult(
        UUID attachmentId, String fileName, String nextPrimaryFileName,
        LocalDateTime updatedAt
    ) {}
}
