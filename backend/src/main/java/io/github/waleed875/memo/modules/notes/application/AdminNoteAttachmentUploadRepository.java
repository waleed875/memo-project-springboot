package io.github.waleed875.memo.modules.notes.application;

import io.github.waleed875.memo.modules.notes.domain.NoteAttachment;
import java.time.LocalDateTime;
import java.util.UUID;
import java.util.List;

/** Transactional port for the legacy single-file append and primary sync. */
public interface AdminNoteAttachmentUploadRepository {
    UploadResult upload(
        UUID noteId, LocalDateTime expectedUpdatedAt, NoteAttachment attachment,
        UUID actorId
    );

    List<UploadResult> uploadBatch(UUID noteId, LocalDateTime expectedUpdatedAt,
        List<NoteAttachment> attachments, UUID actorId);

    UploadResult replace(UUID noteId, UUID attachmentId, LocalDateTime expectedUpdatedAt,
        NoteAttachment attachment, UUID actorId);

    default UploadResult replaceOwned(UUID noteId, UUID attachmentId, LocalDateTime revision,
        NoteAttachment attachment, UUID actorId) {
        throw new io.github.waleed875.memo.modules.masterdata.application.MasterDataForbiddenException();
    }

    record UploadResult(
        UUID attachmentId, LocalDateTime updatedAt, String contentType, long fileSize
    ) {}
}
