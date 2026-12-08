package io.github.waleed875.memo.modules.notes.api;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import io.github.waleed875.memo.modules.identity.application.UserProfile;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataWriteGate;
import io.github.waleed875.memo.modules.notes.application.NoteCreateCommand;
import io.github.waleed875.memo.modules.notes.application.NoteCreator;
import io.github.waleed875.memo.modules.notes.application.NoteDuplicateClassification;
import io.github.waleed875.memo.platform.security.SessionUserResolver;
import jakarta.servlet.http.HttpServletRequest;
import java.time.LocalDate;
import java.nio.charset.StandardCharsets;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockPart;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@AutoConfigureMockMvc
class NoteCreateCommandControllerTest {
    @Autowired MockMvc mvc;
    @MockitoBean SessionUserResolver sessions;
    @MockitoBean NoteCreator creator;
    @MockitoBean MasterDataWriteGate gate;

    private final UUID operation = UUID.randomUUID();
    private final UUID note = UUID.randomUUID();
    private final UUID company = UUID.randomUUID();
    private final UUID type = UUID.randomUUID();
    private final UUID field = UUID.randomUUID();

    private String payload() {
        return """
            {
              "operationId":"%s", "noteId":"%s",
              "candidate": {
                "noteNumber":"12345", "companyId":"%s", "noteTypeId":"%s",
                "arrivalAt":"2026-11-24", "saveAsDraft":true,
                "markAllIndicatorsCorrect":false,
                "fieldValues":[{"fieldId":"%s","value":"Correct"}]
              },
              "notes":"اختبار", "relatedNoteIds":[]
            }
            """.formatted(operation, note, company, type, field);
    }

    private void user(String role, UUID id) {
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.of(
            new UserProfile(id, "test", "Test", role)));
    }

    private org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder submit(String json) {
        return post("/api/internal/notes").with(csrf())
            .contentType(MediaType.APPLICATION_JSON).content(json);
    }

    @Test void anonymousCsrfAndViewerAreDeniedBeforeDatabaseWrite() throws Exception {
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        mvc.perform(submit(payload())).andExpect(status().isUnauthorized());
        user("ADMIN", UUID.randomUUID());
        mvc.perform(post("/api/internal/notes")
            .contentType(MediaType.APPLICATION_JSON).content(payload()))
            .andExpect(status().isForbidden());
        user("VIEWER", UUID.randomUUID());
        mvc.perform(submit(payload())).andExpect(status().isForbidden());
        verifyNoInteractions(creator);
    }

    @Test void validDraftPersistsUsingSessionIdentityAndExplicitOperationId() throws Exception {
        UUID actor = UUID.randomUUID();
        user("DATA_ENTRY", actor);
        when(creator.create(any(NoteCreateCommand.class), eq(actor), any(LocalDate.class)))
            .thenAnswer(call -> ((NoteCreateCommand) call.getArgument(0)).noteId());
        mvc.perform(multipart("/api/internal/notes").part(commandPart(payload()), filePart("scan.pdf", pdf())).with(csrf())).andExpect(status().isOk())
            .andExpect(jsonPath("$.id").value(note.toString()))
            .andExpect(jsonPath("$.message").value("تم حفظ المذكرة بنجاح."));
        var capture = ArgumentCaptor.forClass(NoteCreateCommand.class);
        verify(creator).create(capture.capture(), eq(actor), any(LocalDate.class));
        assertEquals(operation, capture.getValue().operationId());
        assertEquals(note, capture.getValue().noteId());
        assertEquals(company, capture.getValue().candidate().companyId());
        assertTrue(capture.getValue().candidate().saveAsDraft());
        assertEquals(1, capture.getValue().candidate().fieldValues().size());
        assertEquals("scan.pdf", capture.getValue().attachment().fileName());
    }

    @Test void newMemoWithoutAttachmentIsRejected() throws Exception {
        user("ADMIN", UUID.randomUUID());
        mvc.perform(submit(payload())).andExpect(status().isBadRequest())
            .andExpect(jsonPath("$.message").value("يجب إرفاق صورة أو ملف PDF واحد على الأقل لحفظ المذكرة الجديدة."));
        verifyNoInteractions(creator);
    }

    private MockPart commandPart(String json) {
        var part = new MockPart("command", json.getBytes(StandardCharsets.UTF_8));
        part.getHeaders().setContentType(MediaType.APPLICATION_JSON);
        return part;
    }

    private MockPart filePart(String name, byte[] bytes) {
        var part = new MockPart("file", name, bytes);
        part.getHeaders().setContentType(MediaType.APPLICATION_PDF);
        return part;
    }

    private byte[] pdf() {
        return "%PDF-1.4\n%%EOF\n".getBytes(StandardCharsets.US_ASCII);
    }

    @Test void multipartCreatePassesOriginalBytesAndStableIdsToCreator() throws Exception {
        UUID actor = UUID.randomUUID();
        user("DATA_ENTRY", actor);
        when(creator.create(any(NoteCreateCommand.class), eq(actor), any(LocalDate.class))).thenReturn(note);
        mvc.perform(multipart("/api/internal/notes")
            .part(commandPart(payload()), filePart("scan.pdf", pdf())).with(csrf()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(note.toString()));
        var capture = ArgumentCaptor.forClass(NoteCreateCommand.class);
        verify(creator).create(capture.capture(), eq(actor), any(LocalDate.class));
        assertEquals(operation, capture.getValue().operationId());
        assertEquals(note, capture.getValue().noteId());
        assertEquals("scan.pdf", capture.getValue().attachment().fileName());
        assertArrayEquals(pdf(), capture.getValue().attachment().bytes());
    }

    @Test void multipartCreatePreservesFileOrderAndUsesLastFileAsPrimary() throws Exception {
        UUID actor = UUID.randomUUID();
        user("DATA_ENTRY", actor);
        when(creator.create(any(NoteCreateCommand.class), eq(actor), any(LocalDate.class))).thenReturn(note);
        mvc.perform(multipart("/api/internal/notes")
            .part(commandPart(payload()), filePart("first.pdf", pdf()), filePart("last.pdf", pdf())).with(csrf()))
            .andExpect(status().isOk());
        var capture = ArgumentCaptor.forClass(NoteCreateCommand.class);
        verify(creator).create(capture.capture(), eq(actor), any(LocalDate.class));
        assertEquals(java.util.List.of("first.pdf", "last.pdf"),
            capture.getValue().attachments().stream().map(a -> a.fileName()).toList());
        assertEquals("last.pdf", capture.getValue().attachment().fileName());
    }

    @Test void multipartCreateRejectsInvalidBytesExtraPartsAndUntrustedFields() throws Exception {
        user("DATA_ENTRY", UUID.randomUUID());
        mvc.perform(multipart("/api/internal/notes").part(commandPart(payload()),
            filePart("scan.pdf", new byte[]{1,2,3})).with(csrf())).andExpect(status().isBadRequest());
        mvc.perform(multipart("/api/internal/notes").part(commandPart(payload()),
            filePart("scan.pdf", pdf()), filePart("other.pdf", new byte[]{1})).with(csrf())).andExpect(status().isBadRequest());
        mvc.perform(multipart("/api/internal/notes").part(commandPart(payload()),
            filePart("scan.pdf", pdf()), new MockPart("extra", new byte[]{1})).with(csrf()))
            .andExpect(status().isBadRequest());
        mvc.perform(multipart("/api/internal/notes").part(commandPart(payload().replace(
            "\"relatedNoteIds\":[]", "\"relatedNoteIds\":[],\"createdBy\":\"fake\"")),
            filePart("scan.pdf", pdf())).with(csrf())).andExpect(status().isBadRequest());
        verifyNoInteractions(creator);
    }

    @Test void multipartCreateRequiresCsrfAndAuthorizedRole() throws Exception {
        user("ADMIN", UUID.randomUUID());
        mvc.perform(multipart("/api/internal/notes").part(commandPart(payload()),
            filePart("scan.pdf", pdf()))).andExpect(status().isForbidden());
        user("VIEWER", UUID.randomUUID());
        mvc.perform(multipart("/api/internal/notes").part(commandPart(payload()),
            filePart("scan.pdf", pdf())).with(csrf())).andExpect(status().isForbidden());
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        mvc.perform(multipart("/api/internal/notes").part(commandPart(payload()),
            filePart("scan.pdf", pdf())).with(csrf())).andExpect(status().isUnauthorized());
        verifyNoInteractions(creator);
    }

    @Test void rejectLegacyFlagsAndUnknownNestedFieldsWithoutWriting() throws Exception {
        user("ADMIN", UUID.randomUUID());
        mvc.perform(submit(payload().replace(
            "\"relatedNoteIds\":[]", "\"relatedNoteIds\":[],\"attachmentBase64\":\"AAAA\"")))
            .andExpect(status().isBadRequest());
        mvc.perform(submit(payload().replace(
            "\"saveAsDraft\":true", "\"saveAsDraft\":true,\"isInvoice\":true")))
            .andExpect(status().isBadRequest());
        mvc.perform(submit(payload().replace(
            "\"value\":\"Correct\"", "\"value\":\"Correct\",\"unsupportedField\":\"x\"")))
            .andExpect(status().isBadRequest());
        verifyNoInteractions(creator);
    }

    @Test void indicatorReasonIsForwardedWithoutDroppingArabicText() throws Exception {
        UUID actor = UUID.randomUUID();
        user("DATA_ENTRY", actor);
        when(creator.create(any(NoteCreateCommand.class), eq(actor), any(LocalDate.class)))
            .thenReturn(note);
        String request = payload().replace(
            "\"value\":\"Correct\"", "\"value\":\"Incorrect\",\"inactiveReason\":\"خلل في القياس\"");
        mvc.perform(multipart("/api/internal/notes").part(commandPart(request), filePart("scan.pdf", pdf())).with(csrf())).andExpect(status().isOk());
        var command = ArgumentCaptor.forClass(NoteCreateCommand.class);
        verify(creator).create(command.capture(), eq(actor), any(LocalDate.class));
        var value = command.getValue().candidate().fieldValues().getFirst();
        assertEquals("خلل في القياس", value.inactiveReason());
        assertEquals("Incorrect", value.value().name());
    }

    @Test void nonTextIndicatorReasonIsRejectedBeforeWriting() throws Exception {
        user("ADMIN", UUID.randomUUID());
        mvc.perform(submit(payload().replace(
            "\"value\":\"Correct\"", "\"value\":\"Correct\",\"inactiveReason\":123")))
            .andExpect(status().isBadRequest());
        verifyNoInteractions(creator);
    }

    @Test void rejectInvalidTypesMissingIdAndNoCreateDecisionOnCreateRoute() throws Exception {
        user("ADMIN", UUID.randomUUID());
        mvc.perform(submit(payload().replace(operation.toString(), "not-a-uuid")))
            .andExpect(status().isBadRequest());
        mvc.perform(submit(payload().replace("\"value\":\"Correct\"", "\"value\":\"Unknown\"")))
            .andExpect(status().isBadRequest());
        mvc.perform(submit(payload().replace(
            "\"relatedNoteIds\":[]",
            "\"relatedNoteIds\":[],\"duplicateResolution\":{\"classification\":\"COMPANY_RESEND\",\"matchedNoteId\":\"" + UUID.randomUUID() + "\"}")))
            .andExpect(status().isBadRequest());
        verifyNoInteractions(creator);
    }

    @Test void explicitCompanyDuplicateIsMappedForAtomicVerificationByRepository() throws Exception {
        UUID actor = UUID.randomUUID(), matched = UUID.randomUUID();
        user("ADMIN", actor);
        when(creator.create(any(NoteCreateCommand.class), eq(actor), any(LocalDate.class)))
            .thenReturn(note);
        String request = payload().replace(
            "\"relatedNoteIds\":[]",
            "\"relatedNoteIds\":[],\"duplicateResolution\":{\"classification\":\"COMPANY_DUPLICATE_NUMBER\",\"matchedNoteId\":\"" + matched + "\"}");
        mvc.perform(multipart("/api/internal/notes").part(commandPart(request), filePart("scan.pdf", pdf())).with(csrf())).andExpect(status().isOk());
        var command = ArgumentCaptor.forClass(NoteCreateCommand.class);
        verify(creator).create(command.capture(), eq(actor), any(LocalDate.class));
        assertEquals(NoteDuplicateClassification.COMPANY_DUPLICATE_NUMBER,
            command.getValue().resolution().classification());
        assertEquals(matched, command.getValue().resolution().matchedNoteId());
    }
}
