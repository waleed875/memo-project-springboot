package io.github.waleed875.memo.modules.notes.application;

import static org.junit.jupiter.api.Assertions.*;

import io.github.waleed875.memo.modules.identity.application.UserProfile;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataForbiddenException;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataReadOnlyException;
import io.github.waleed875.memo.modules.masterdata.application.UnauthenticatedMasterDataAccess;
import io.github.waleed875.memo.modules.notes.domain.NoteAttachment;
import io.github.waleed875.memo.modules.notes.domain.NoteSaveValidationException;
import java.time.LocalDateTime;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class AdminNoteAttachmentUploadServiceTest {
    static class Recorder implements AdminNoteAttachmentUploadRepository {
        public java.util.List<UploadResult> uploadBatch(UUID id, LocalDateTime version, java.util.List<NoteAttachment> files, UUID user) {
            return files.stream().map(file -> upload(id, version, file, user)).toList();
        }
        public UploadResult replace(UUID id, UUID attachmentId, LocalDateTime revision, NoteAttachment file, UUID user) {
            return upload(id, revision, file, user);
        }
        int writes;
        UUID actor;
        public UploadResult upload(UUID id, LocalDateTime version, NoteAttachment file, UUID user) {
            writes++;
            actor = user;
            return new UploadResult(UUID.randomUUID(), version, "application/pdf", file.size());
        }
    }

    static UserProfile profile(String role) {
        return new UserProfile(UUID.randomUUID(), "user", "User", role);
    }

    static NoteAttachment pdf() {
        return new NoteAttachment("proof.pdf",
            "%PDF-1.4\n1 0 obj\nendobj\n%%EOF\n"
                .getBytes(java.nio.charset.StandardCharsets.US_ASCII));
    }

    static AdminNoteAttachmentUploadCommand command(NoteAttachment attachment) {
        return new AdminNoteAttachmentUploadCommand(UUID.randomUUID(),
            LocalDateTime.parse("2026-11-24T11:00:00"), attachment);
    }

    @Test void rejectsUnauthenticatedNonAdminAndInvalidRoleBeforeGate() {
        var repo = new Recorder();
        int[] gates = {0};
        var service = new AdminNoteAttachmentUploadService(repo, () -> gates[0]++);
        assertThrows(UnauthenticatedMasterDataAccess.class,
            () -> service.upload(null, command(pdf())));
        for (String role : new String[]{"REVIEWER", "DATA_ENTRY", "VIEWER", "UNKNOWN"}) {
            assertThrows(MasterDataForbiddenException.class,
                () -> service.upload(profile(role), command(pdf())));
        }
        assertEquals(0, repo.writes);
        assertEquals(0, gates[0]);
    }

    @Test void readOnlyAndMalformedFileFailBeforeDatabase() {
        var repo = new Recorder();
        var closed = new AdminNoteAttachmentUploadService(repo,
            () -> { throw new MasterDataReadOnlyException(); });
        assertThrows(MasterDataReadOnlyException.class,
            () -> closed.upload(profile("ADMIN"), command(pdf())));
        var open = new AdminNoteAttachmentUploadService(repo, () -> {});
        assertThrows(NoteSaveValidationException.class,
            () -> open.upload(profile("ADMIN"), command(new NoteAttachment("../bad.pdf",
                "%PDF-1.4\n%%EOF".getBytes(java.nio.charset.StandardCharsets.US_ASCII)))));
        assertThrows(NoteSaveValidationException.class,
            () -> open.upload(profile("ADMIN"), command(new NoteAttachment("empty.pdf", new byte[0]))));
        assertThrows(NoteSaveValidationException.class,
            () -> open.upload(profile("ADMIN"),
                new AdminNoteAttachmentUploadCommand(UUID.randomUUID(), null, pdf())));
        assertEquals(0, repo.writes);
    }

    @Test void validatesEntireBatchBeforeRepositoryInvocation() {
        var repo = new Recorder();
        var service = new AdminNoteAttachmentUploadService(repo, () -> {});
        var id = UUID.randomUUID();
        var revision = LocalDateTime.parse("2026-12-07T10:00:00");
        var admin = profile("ADMIN");
        assertThrows(NoteSaveValidationException.class, () -> service.uploadBatch(admin,id,revision,
            java.util.List.of(pdf(),new NoteAttachment("bad.pdf",new byte[0]))));
        assertEquals(0,repo.writes);
        assertThrows(NoteSaveValidationException.class, () -> service.uploadBatch(admin,id,revision,
            java.util.Collections.nCopies(11,pdf())));
        assertEquals(0,repo.writes);
        assertEquals(2,service.uploadBatch(admin,id,revision,java.util.List.of(pdf(),pdf())).size());
        assertEquals(2,repo.writes);
    }

    @Test void replacementValidatesRoleRevisionAndFileBeforeDatabase() {
        var repo = new Recorder();
        var service = new AdminNoteAttachmentUploadService(repo, () -> {});
        UUID note=UUID.randomUUID(), attachment=UUID.randomUUID();
        var revision=LocalDateTime.parse("2026-12-07T10:00:00");
        assertThrows(MasterDataForbiddenException.class,()->service.replace(profile("DATA_ENTRY"),note,attachment,revision,pdf()));
        assertThrows(NoteSaveValidationException.class,()->service.replace(profile("ADMIN"),note,attachment,null,pdf()));
        assertThrows(NoteSaveValidationException.class,()->service.replace(profile("ADMIN"),note,attachment,revision,new NoteAttachment("bad.pdf",new byte[0])));
        assertEquals(0,repo.writes);
        var admin=profile("ADMIN");
        service.replace(admin,note,attachment,revision,pdf());
        assertEquals(1,repo.writes);
        assertEquals(admin.id(),repo.actor);
    }

    @Test void usesSessionAdminIdentityForValidFile() {
        var repo = new Recorder();
        var service = new AdminNoteAttachmentUploadService(repo, () -> {});
        UserProfile admin = profile("ADMIN");
        var result = service.upload(admin, command(pdf()));
        assertEquals(admin.id(), repo.actor);
        assertEquals("application/pdf", result.contentType());
        assertEquals(1, repo.writes);
    }
}
