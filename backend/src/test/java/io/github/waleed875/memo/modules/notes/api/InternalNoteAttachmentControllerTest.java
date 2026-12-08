package io.github.waleed875.memo.modules.notes.api;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import io.github.waleed875.memo.modules.identity.application.UserProfile;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataWriteGate;
import io.github.waleed875.memo.modules.notes.application.*;
import io.github.waleed875.memo.platform.security.SessionUserResolver;
import jakarta.servlet.http.HttpServletRequest;
import java.time.LocalDateTime;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@AutoConfigureMockMvc
class InternalNoteAttachmentControllerTest {
    @Autowired MockMvc mvc;
    @MockitoBean SessionUserResolver sessions;
    @MockitoBean MasterDataWriteGate gate;
    @MockitoBean AdminNoteAttachmentUploadRepository uploadRepository;
    @MockitoBean AdminNoteAttachmentDeleteRepository deleteRepository;
    @MockitoBean NoteAttachmentDownloadReader reader;

    private final UUID note = UUID.randomUUID();
    private final UUID attachment = UUID.randomUUID();
    private static final String REV = "2026-11-24T10:20:30";

    private void actor(String role, UUID id) {
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.of(
            new UserProfile(id, "test", "Test", role)));
    }

    private String download() {
        return "/api/internal/notes/" + note + "/attachments/" + attachment;
    }

    @Test void downloadRequiresSessionAndDoesNotExposeMissingFiles() throws Exception {
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        mvc.perform(get(download())).andExpect(status().isUnauthorized());
        verifyNoInteractions(reader);
        actor("DATA_ENTRY", UUID.randomUUID());
        mvc.perform(get(download())).andExpect(status().isNotFound());
        verify(reader).find(eq(note), eq(attachment), any(UUID.class));
    }

    @Test void invoiceDownloadAndPreviewRequireSessionAndUseScopedReader() throws Exception {
        String path = "/api/internal/notes/" + note + "/source/invoices/" + attachment + "/attachment";
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        mvc.perform(get(path)).andExpect(status().isUnauthorized());
        verifyNoInteractions(reader);
        UUID user = UUID.randomUUID();
        actor("DATA_ENTRY", user);
        when(reader.findInvoice(note, attachment, user)).thenReturn(Optional.empty());
        mvc.perform(get(path)).andExpect(status().isNotFound());
        byte[] pdf = "%PDF-1.4\n%%EOF".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        when(reader.findInvoice(note, attachment, user)).thenReturn(Optional.of(new DownloadedNoteAttachment("invoice.pdf",pdf)));
        mvc.perform(get(path)).andExpect(status().isOk())
            .andExpect(header().string("Content-Type","application/octet-stream"))
            .andExpect(header().string("Cache-Control","no-store"))
            .andExpect(header().string("X-Content-Type-Options","nosniff"))
            .andExpect(header().string("Content-Disposition",org.hamcrest.Matchers.containsString("attachment")))
            .andExpect(content().bytes(pdf));
        mvc.perform(get(path).param("preview","true")).andExpect(status().isOk())
            .andExpect(header().string("Content-Type","application/pdf")).andExpect(content().bytes(pdf));
        when(reader.findInvoice(note, attachment, user)).thenReturn(Optional.of(new DownloadedNoteAttachment("fake.pdf",new byte[]{1,2,3})));
        mvc.perform(get(path).param("preview","true")).andExpect(status().isUnsupportedMediaType());
        verify(reader,never()).find(any(),any(),any());
    }

    @Test void authorizedDownloadForcesSafeHeadersAndAttachmentDisposition() throws Exception {
        UUID user = UUID.randomUUID();
        actor("DATA_ENTRY", user);
        byte[] bytes = "%PDF-1.4\n%%EOF".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        when(reader.find(note, attachment, user)).thenReturn(Optional.of(
            new DownloadedNoteAttachment("report.pdf", bytes)));
        mvc.perform(get(download()))
            .andExpect(status().isOk())
            .andExpect(header().string("Cache-Control", "no-store"))
            .andExpect(header().string("X-Content-Type-Options", "nosniff"))
            .andExpect(header().string("Content-Type", "application/octet-stream"))
            .andExpect(header().string("Content-Disposition",
                org.hamcrest.Matchers.containsString("attachment")))
            .andExpect(content().bytes(bytes));
        assertEquals("report_pdf", InternalNoteAttachmentController.safeName("report/pdf"));
    }

    @Test void authorizedPdfPreviewReturnsValidatedBytesWithoutChangingDownloadContract() throws Exception {
        UUID user = UUID.randomUUID();
        actor("DATA_ENTRY", user);
        byte[] bytes = "%PDF-1.4\n%%EOF".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        when(reader.find(note, attachment, user)).thenReturn(Optional.of(
            new DownloadedNoteAttachment("report.pdf", bytes)));
        mvc.perform(get(download()).param("preview", "true"))
            .andExpect(status().isOk())
            .andExpect(header().string("Cache-Control", "no-store"))
            .andExpect(header().string("X-Content-Type-Options", "nosniff"))
            .andExpect(header().string("Content-Type", "application/pdf"))
            .andExpect(header().string("Content-Disposition",
                org.hamcrest.Matchers.containsString("attachment")))
            .andExpect(content().bytes(bytes));
        mvc.perform(get(download())).andExpect(status().isOk())
            .andExpect(header().string("Content-Type", "application/octet-stream"))
            .andExpect(content().bytes(bytes));
        verify(reader, times(2)).find(note, attachment, user);
    }

    @Test void previewRejectsMislabelledContentAndUnsupportedTypes() throws Exception {
        UUID user = UUID.randomUUID();
        actor("REVIEWER", user);
        when(reader.find(note, attachment, user)).thenReturn(Optional.of(
            new DownloadedNoteAttachment("report.pdf", "<html>not a PDF</html>".getBytes())))
            .thenReturn(Optional.of(new DownloadedNoteAttachment("picture.tiff", new byte[]{73,73,42,0})));
        mvc.perform(get(download()).param("preview", "true"))
            .andExpect(status().isUnsupportedMediaType()).andExpect(content().string(""));
        mvc.perform(get(download()).param("preview", "true"))
            .andExpect(status().isUnsupportedMediaType()).andExpect(content().string(""));
    }

    @Test void supportedRasterPreviewsUseValidatedMimeAndRetainDownloadContract() throws Exception {
        UUID user=UUID.randomUUID();
        actor("DATA_ENTRY",user);
        var images=java.util.Map.of(
            "scan.png",new byte[]{(byte)137,80,78,71,13,10,26,10},
            "scan.jpg",new byte[]{(byte)255,(byte)216,(byte)255},
            "scan.gif","GIF89a".getBytes(java.nio.charset.StandardCharsets.US_ASCII),
            "scan.bmp",new byte[]{66,77});
        var types=java.util.Map.of("scan.png","image/png","scan.jpg","image/jpeg","scan.gif","image/gif","scan.bmp","image/bmp");
        for(var image:images.entrySet()) {
            when(reader.find(note,attachment,user)).thenReturn(Optional.of(new DownloadedNoteAttachment(image.getKey(),image.getValue())));
            mvc.perform(get(download()).param("preview","true")).andExpect(status().isOk())
                .andExpect(header().string("Content-Type",types.get(image.getKey())))
                .andExpect(header().string("Cache-Control","no-store"))
                .andExpect(header().string("X-Content-Type-Options","nosniff"))
                .andExpect(header().string("Content-Disposition",org.hamcrest.Matchers.containsString("attachment")))
                .andExpect(content().bytes(image.getValue()));
            mvc.perform(get(download())).andExpect(status().isOk())
                .andExpect(header().string("Content-Type","application/octet-stream"));
        }
        when(reader.find(note,attachment,user)).thenReturn(Optional.of(new DownloadedNoteAttachment("fake.png","<svg/>".getBytes())));
        mvc.perform(get(download()).param("preview","true")).andExpect(status().isUnsupportedMediaType());
        when(reader.find(note,attachment,user)).thenReturn(Optional.of(new DownloadedNoteAttachment("active.svg","<svg/>".getBytes())));
        mvc.perform(get(download()).param("preview","true")).andExpect(status().isUnsupportedMediaType());
    }

    @Test void previewUsesSameSessionAndScopedReaderAsDownload() throws Exception {
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        mvc.perform(get(download()).param("preview", "true"))
            .andExpect(status().isUnauthorized());
        verifyNoInteractions(reader);
        UUID user = UUID.randomUUID();
        actor("DATA_ENTRY", user);
        when(reader.find(note, attachment, user)).thenReturn(Optional.empty());
        mvc.perform(get(download()).param("preview", "true")).andExpect(status().isNotFound());
        verify(reader).find(note, attachment, user);
    }

    @Test void listingDistinguishesEmptyFromInaccessibleAndDoesNotExposeBytes() throws Exception {
        String list = "/api/internal/notes/" + note + "/attachments";
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        mvc.perform(get(list)).andExpect(status().isUnauthorized());
        verifyNoInteractions(reader);
        UUID user = UUID.randomUUID();
        actor("DATA_ENTRY", user);
        when(reader.list(note, user)).thenReturn(Optional.empty());
        mvc.perform(get(list)).andExpect(status().isNotFound());
        when(reader.list(note, user)).thenReturn(Optional.of(java.util.List.of()));
        mvc.perform(get(list)).andExpect(status().isOk()).andExpect(content().json("[]"));
        when(reader.list(note, user)).thenReturn(Optional.of(java.util.List.of(
            new NoteAttachmentMetadata("primary", note, "old.pdf", "application/pdf",
                15L, LocalDateTime.parse(REV), user))));
        mvc.perform(get(list)).andExpect(status().isOk())
            .andExpect(header().string("Cache-Control", "no-store"))
            .andExpect(jsonPath("$[0].id").value("primary"))
            .andExpect(jsonPath("$[0].fileName").value("old.pdf"))
            .andExpect(jsonPath("$[0].fileSize").value(15))
            .andExpect(jsonPath("$[0].bytes").doesNotExist())
            .andExpect(jsonPath("$[0].fileData").doesNotExist());
    }

    @Test void historicalPrimaryUsesSameProtectedPdfResponse() throws Exception {
        String primary = "/api/internal/notes/" + note + "/attachments/primary";
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        mvc.perform(get(primary).param("preview", "true")).andExpect(status().isUnauthorized());
        verifyNoInteractions(reader);
        UUID user = UUID.randomUUID();
        actor("DATA_ENTRY", user);
        mvc.perform(get(primary).param("preview", "true")).andExpect(status().isNotFound());
        byte[] bytes = "%PDF-1.4\n%%EOF".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        when(reader.findPrimary(note, user)).thenReturn(Optional.of(new DownloadedNoteAttachment("old.pdf", bytes)));
        mvc.perform(get(primary).param("preview", "true")).andExpect(status().isOk())
            .andExpect(header().string("Content-Type", "application/pdf"))
            .andExpect(content().bytes(bytes));
        verify(reader, times(2)).findPrimary(note, user);
        verify(reader, never()).find(any(), any(), any());
    }

    @Test void anonymousAndMissingCsrfCannotChangeAttachments() throws Exception {
        MockMultipartFile file = new MockMultipartFile(
            "file", "test.pdf", "application/pdf", "%PDF-1.4\n%%EOF".getBytes());
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        mvc.perform(multipart("/api/internal/notes/{id}/admin/attachments", note)
                .file(file).with(csrf()).param("expectedUpdatedAt", REV))
            .andExpect(status().isUnauthorized());
        actor("ADMIN", UUID.randomUUID());
        mvc.perform(multipart("/api/internal/notes/{id}/admin/attachments", note)
                .file(file).param("expectedUpdatedAt", REV))
            .andExpect(status().isForbidden());
        mvc.perform(delete("/api/internal/notes/{id}/admin/attachments/{aid}", note, attachment)
                .param("expectedUpdatedAt", REV))
            .andExpect(status().isForbidden());
        verifyNoInteractions(uploadRepository, deleteRepository);
    }

    @Test void adminUploadCallsExistingTransactionalPortAndReturnsRevision() throws Exception {
        UUID user = UUID.randomUUID();
        actor("ADMIN", user);
        byte[] bytes = "%PDF-1.4\n%%EOF".getBytes();
        MockMultipartFile file = new MockMultipartFile(
            "file", "report.pdf", "application/pdf", bytes);
        when(uploadRepository.upload(eq(note), any(LocalDateTime.class), any(), eq(user)))
            .thenReturn(new AdminNoteAttachmentUploadRepository.UploadResult(
                attachment, LocalDateTime.parse(REV).plusSeconds(1), "application/pdf", bytes.length));
        mvc.perform(multipart("/api/internal/notes/{id}/admin/attachments", note)
                .file(file).with(csrf()).param("expectedUpdatedAt", REV))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.id").value(attachment.toString()));
        var fileCaptor = ArgumentCaptor.forClass(
            io.github.waleed875.memo.modules.notes.domain.NoteAttachment.class);
        verify(uploadRepository).upload(eq(note), eq(LocalDateTime.parse(REV)),
            fileCaptor.capture(), eq(user));
        assertArrayEquals(bytes, fileCaptor.getValue().bytes());
    }

    @Test void batchRequiresAdminCsrfAndValidatesAllFilesBeforeWrite() throws Exception {
        String route="/api/internal/notes/{id}/admin/attachments/batch";
        byte[] bytes="%PDF-1.4\n%%EOF".getBytes();
        var first=new MockMultipartFile("files","a.pdf","application/pdf",bytes);
        var second=new MockMultipartFile("files","b.pdf","application/pdf",bytes);
        var invalid=new MockMultipartFile("files","bad.pdf","application/pdf","not-pdf".getBytes());
        UUID user=UUID.randomUUID();
        actor("DATA_ENTRY",user);
        mvc.perform(multipart(route,note).file(first).file(second).with(csrf()).param("expectedUpdatedAt",REV))
            .andExpect(status().isForbidden());
        actor("ADMIN",user);
        mvc.perform(multipart(route,note).file(first).file(second).param("expectedUpdatedAt",REV))
            .andExpect(status().isForbidden());
        mvc.perform(multipart(route,note).file(first).file(invalid).with(csrf()).param("expectedUpdatedAt",REV))
            .andExpect(status().isBadRequest());
        verifyNoInteractions(uploadRepository);
        var next=LocalDateTime.parse(REV).plusSeconds(1);
        UUID other=UUID.randomUUID();
        when(uploadRepository.uploadBatch(eq(note),eq(LocalDateTime.parse(REV)),anyList(),eq(user)))
            .thenReturn(java.util.List.of(
                new AdminNoteAttachmentUploadRepository.UploadResult(attachment,next,"application/pdf",bytes.length),
                new AdminNoteAttachmentUploadRepository.UploadResult(other,next,"application/pdf",bytes.length)));
        mvc.perform(multipart(route,note).file(first).file(second).with(csrf()).param("expectedUpdatedAt",REV))
            .andExpect(status().isOk()).andExpect(jsonPath("$.ids[0]").value(attachment.toString()))
            .andExpect(jsonPath("$.ids[1]").value(other.toString()));
        verify(uploadRepository).uploadBatch(eq(note),eq(LocalDateTime.parse(REV)),
            argThat(list->list.size()==2&&list.getFirst().fileName().equals("a.pdf")&&list.getLast().fileName().equals("b.pdf")),eq(user));
    }

    @Test void replacementRequiresAdminCsrfAndReturnsNewIdentity() throws Exception {
        var route="/api/internal/notes/{id}/admin/attachments/{attachmentId}/replace";
        byte[] bytes="%PDF-1.4\n%%EOF".getBytes();
        var file=new MockMultipartFile("file","replacement.pdf","application/pdf",bytes);
        UUID user=UUID.randomUUID(), replacement=UUID.randomUUID();
        actor("DATA_ENTRY",user);
        mvc.perform(multipart(route,note,attachment).file(file).with(csrf()).param("expectedUpdatedAt",REV))
            .andExpect(status().isForbidden());
        actor("ADMIN",user);
        mvc.perform(multipart(route,note,attachment).file(file).param("expectedUpdatedAt",REV))
            .andExpect(status().isForbidden());
        verifyNoInteractions(uploadRepository);
        when(uploadRepository.replace(eq(note),eq(attachment),eq(LocalDateTime.parse(REV)),any(),eq(user)))
            .thenReturn(new AdminNoteAttachmentUploadRepository.UploadResult(replacement,LocalDateTime.parse(REV).plusSeconds(1),"application/pdf",bytes.length));
        mvc.perform(multipart(route,note,attachment).file(file).with(csrf()).param("expectedUpdatedAt",REV))
            .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(replacement.toString()));
        verify(uploadRepository).replace(eq(note),eq(attachment),eq(LocalDateTime.parse(REV)),
            argThat(value->value.fileName().equals("replacement.pdf")),eq(user));
    }

    @Test void viewerCannotWriteAndInvalidPdfCannotReachRepository() throws Exception {
        MockMultipartFile file = new MockMultipartFile(
            "file", "report.pdf", "application/pdf", "%PDF-1.4\n%%EOF".getBytes());
        actor("VIEWER", UUID.randomUUID());
        mvc.perform(multipart("/api/internal/notes/{id}/admin/attachments", note)
                .file(file).with(csrf()).param("expectedUpdatedAt", REV))
            .andExpect(status().isForbidden());
        actor("ADMIN", UUID.randomUUID());
        MockMultipartFile invalid = new MockMultipartFile(
            "file", "report.pdf", "application/pdf", "not-a-pdf".getBytes());
        mvc.perform(multipart("/api/internal/notes/{id}/admin/attachments", note)
                .file(invalid).with(csrf()).param("expectedUpdatedAt", REV))
            .andExpect(status().isBadRequest());
        verifyNoInteractions(uploadRepository);
    }

    @Test void deleteUsesBothIdentifiersAndMapsMissingTo404() throws Exception {
        UUID user = UUID.randomUUID();
        actor("ADMIN", user);
        when(deleteRepository.delete(note, attachment, LocalDateTime.parse(REV), user))
            .thenReturn(new AdminNoteAttachmentDeleteRepository.DeleteResult(
                attachment, "removed.pdf", null, LocalDateTime.parse(REV).plusSeconds(1)));
        mvc.perform(delete("/api/internal/notes/{id}/admin/attachments/{aid}", note, attachment)
                .param("expectedUpdatedAt", REV).with(csrf()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.id").value(attachment.toString()));
        verify(deleteRepository).delete(note, attachment, LocalDateTime.parse(REV), user);
        when(deleteRepository.delete(note, attachment, LocalDateTime.parse(REV), user))
            .thenThrow(new NoteAttachmentNotFound());
        mvc.perform(delete("/api/internal/notes/{id}/admin/attachments/{aid}", note, attachment)
                .param("expectedUpdatedAt", REV).with(csrf()))
            .andExpect(status().isNotFound());
    }

    @Test void originalAttachmentPathsRemainClosed() throws Exception {
        actor("ADMIN", UUID.randomUUID());
        mvc.perform(get("/api/notes/{id}/attachments/{aid}", note, attachment))
            .andExpect(status().isForbidden());
        mvc.perform(multipart("/api/notes/{id}/attachments", note)
                .file(new MockMultipartFile("file", "report.pdf", "application/pdf",
                    "%PDF-1.4\n%%EOF".getBytes())).with(csrf()))
            .andExpect(status().isForbidden());
    }
}
