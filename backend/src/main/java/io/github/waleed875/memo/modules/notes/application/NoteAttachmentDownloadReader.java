package io.github.waleed875.memo.modules.notes.application;
import java.util.Optional;
import java.util.List;
import java.util.UUID;
/** The implementation must verify the active role and note owner in the same query as file bytes. */
public interface NoteAttachmentDownloadReader {
    Optional<DownloadedNoteAttachment> find(UUID noteId, UUID attachmentId, UUID actorId);
    default Optional<DownloadedNoteAttachment> findInvoice(UUID noteId, UUID invoiceId, UUID actorId) {
        return Optional.empty();
    }
    /** Empty Optional means absent or inaccessible; an empty list means no files. */
    default Optional<List<NoteAttachmentMetadata>> list(UUID noteId, UUID actorId) {
        return Optional.empty();
    }
    default Optional<DownloadedNoteAttachment> findPrimary(UUID noteId, UUID actorId) {
        return Optional.empty();
    }
}
