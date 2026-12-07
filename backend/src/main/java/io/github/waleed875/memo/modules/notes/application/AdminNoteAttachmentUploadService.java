package io.github.waleed875.memo.modules.notes.application;

import io.github.waleed875.memo.modules.identity.application.UserProfile;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataForbiddenException;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataWriteGate;
import io.github.waleed875.memo.modules.masterdata.application.UnauthenticatedMasterDataAccess;
import io.github.waleed875.memo.modules.notes.domain.NoteAttachmentPolicy;
import io.github.waleed875.memo.modules.notes.domain.NoteSaveValidationException;
import io.github.waleed875.memo.sharedkernel.identity.MemoRole;
import java.util.UUID;
import java.util.List;
import java.time.LocalDateTime;
import io.github.waleed875.memo.modules.notes.domain.NoteAttachment;

/**
 * Narrow internal command. Only admins can append one validated file; the
 * legacy public POST multipart endpoint is intentionally not exposed here.
 */
public final class AdminNoteAttachmentUploadService {
    private static final UUID EMPTY = new UUID(0L, 0L);
    private final AdminNoteAttachmentUploadRepository repository;
    private final MasterDataWriteGate writeGate;

    public AdminNoteAttachmentUploadService(
        AdminNoteAttachmentUploadRepository repository, MasterDataWriteGate writeGate
    ) {
        this.repository = repository;
        this.writeGate = writeGate;
    }

    public AdminNoteAttachmentUploadRepository.UploadResult upload(
        UserProfile actor, AdminNoteAttachmentUploadCommand command
    ) {
        authorize(actor);
        if (command == null || command.noteId() == null || EMPTY.equals(command.noteId())
            || command.expectedUpdatedAt() == null || command.attachment() == null) {
            throw new NoteSaveValidationException(
                "معرّف المذكرة ونسخة التعديل والمرفق مطلوبة.");
        }
        // Content signature, extension and 10 MiB limits: ported C# policy.
        NoteAttachmentPolicy.validate(command.attachment());
        return repository.upload(
            command.noteId(), command.expectedUpdatedAt(), command.attachment(), actor.id());
    }

    public List<AdminNoteAttachmentUploadRepository.UploadResult> uploadBatch(
        UserProfile actor, UUID noteId, LocalDateTime revision, List<NoteAttachment> attachments
    ) {
        authorize(actor);
        if (noteId == null || EMPTY.equals(noteId) || revision == null)
            throw new NoteSaveValidationException("معرّف المذكرة ونسخة التعديل مطلوبان.");
        validateBatch(attachments);
        return repository.uploadBatch(noteId, revision, List.copyOf(attachments), actor.id());
    }

    public AdminNoteAttachmentUploadRepository.UploadResult replace(
        UserProfile actor, UUID noteId, UUID attachmentId, LocalDateTime revision, NoteAttachment file
    ) {
        return replaceForRole(actor, noteId, attachmentId, revision, file, MemoRole.ADMIN);
    }

    public AdminNoteAttachmentUploadRepository.UploadResult replaceOwned(
        UserProfile actor, UUID noteId, UUID attachmentId, LocalDateTime revision, NoteAttachment file
    ) {
        return replaceForRole(actor, noteId, attachmentId, revision, file, MemoRole.DATA_ENTRY);
    }

    private AdminNoteAttachmentUploadRepository.UploadResult replaceForRole(
        UserProfile actor, UUID noteId, UUID attachmentId, LocalDateTime revision, NoteAttachment file, MemoRole required
    ) {
        authorize(actor, required);
        if (noteId == null || EMPTY.equals(noteId) || attachmentId == null || EMPTY.equals(attachmentId)
            || revision == null || file == null)
            throw new NoteSaveValidationException("المذكرة والمرفق ونسخة التعديل والملف البديل مطلوبة.");
        NoteAttachmentPolicy.validate(file);
        if (required == MemoRole.DATA_ENTRY) return repository.replaceOwned(noteId, attachmentId, revision, file, actor.id());
        return repository.replace(noteId, attachmentId, revision, file, actor.id());
    }

    public static void validateBatch(List<NoteAttachment> attachments) {
        if (attachments == null || attachments.isEmpty() || attachments.size() > 10)
            throw new NoteSaveValidationException("اختر من ملف واحد إلى عشرة ملفات.");
        long total = 0;
        for (NoteAttachment attachment : attachments) {
            if (attachment == null) throw new NoteSaveValidationException("المرفق مطلوب.");
            NoteAttachmentPolicy.validate(attachment);
            total += attachment.size();
            if (total > NoteAttachmentPolicy.MAX_BYTES)
                throw new NoteSaveValidationException("إجمالي حجم الدفعة لا يتجاوز 10 ميغابايت.");
        }
    }

    private void authorize(UserProfile actor) { authorize(actor, MemoRole.ADMIN); }

    private void authorize(UserProfile actor, MemoRole required) {
        if (actor == null || actor.id() == null || EMPTY.equals(actor.id())
            || actor.role() == null) {
            throw new UnauthenticatedMasterDataAccess();
        }
        MemoRole role;
        try {
            role = MemoRole.fromDatabase(actor.role());
        } catch (IllegalArgumentException ex) {
            throw new MasterDataForbiddenException();
        }
        if (role != required) throw new MasterDataForbiddenException();
        writeGate.requireWritable();
    }

}
