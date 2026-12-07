package io.github.waleed875.memo.modules.notes.application;

import java.time.LocalDateTime;
import java.util.UUID;

/** Metadata only; "primary" identifies an unrepresented historical attachment. */
public record NoteAttachmentMetadata(
    String id, UUID noteId, String fileName, String contentType,
    long fileSize, LocalDateTime createdAt, UUID createdBy
) {}
