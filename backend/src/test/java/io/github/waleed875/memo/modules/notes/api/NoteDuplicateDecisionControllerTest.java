package io.github.waleed875.memo.modules.notes.api;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import io.github.waleed875.memo.modules.identity.application.UserProfile;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataWriteGate;
import io.github.waleed875.memo.modules.notes.application.*;
import io.github.waleed875.memo.platform.security.SessionUserResolver;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@AutoConfigureMockMvc
class NoteDuplicateDecisionControllerTest {
    @Autowired MockMvc mvc;
    @MockitoBean SessionUserResolver sessions;
    @MockitoBean MasterDataWriteGate gate;
    @MockitoBean NoteDuplicateDecisionRepository repository;
    private final UUID actor=UUID.randomUUID(), matched=UUID.randomUUID(), company=UUID.randomUUID(), type=UUID.randomUUID();
    private static final String URL="/api/internal/notes/duplicates/decision";
    private void role(String role) {
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.of(new UserProfile(actor,"test","Test",role)));
    }
    private String payload(String classification) {
        return """
            {"classification":"%s","matchedNoteId":"%s","noteNumber":"123","companyId":"%s","noteTypeId":"%s","writingDate":"2026-12-01","isInvoice":false}
            """.formatted(classification,matched,company,type);
    }
    @Test void authenticationAndCsrfAreRequired() throws Exception {
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        mvc.perform(post(URL).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(payload("COMPANY_RESEND")))
            .andExpect(status().isUnauthorized());
        role("ADMIN");
        mvc.perform(post(URL).contentType(MediaType.APPLICATION_JSON).content(payload("COMPANY_RESEND")))
            .andExpect(status().isForbidden());
        role("VIEWER");
        mvc.perform(post(URL).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(payload("COMPANY_RESEND")))
            .andExpect(status().isForbidden());
        verifyNoInteractions(repository);
    }
    @Test void bothNoCreateDecisionsReturnExplicitNoSaveResult() throws Exception {
        role("DATA_ENTRY");
        for (var classification : new String[]{"COMPANY_RESEND","DATA_ENTRY_DUPLICATE_ATTEMPT"}) {
            mvc.perform(post(URL).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(payload(classification)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.noteSaved").value(false));
            verify(repository).record(argThat(c->c.classification().name().equals(classification)
                &&c.matchedNoteId().equals(matched)&&c.companyId().equals(company)),eq(actor));
        }
        verify(gate,times(2)).requireWritable();
    }
    @Test void creationClassificationAndStaleMatchesAreNotAccepted() throws Exception {
        role("ADMIN");
        mvc.perform(post(URL).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(payload("COMPANY_DUPLICATE_NUMBER")))
            .andExpect(status().isBadRequest());
        verifyNoInteractions(repository);
        doThrow(new NoteCreateConflict("المذكرة لم تعد مطابقة")).when(repository).record(any(),eq(actor));
        mvc.perform(post(URL).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(payload("COMPANY_RESEND")))
            .andExpect(status().isConflict());
    }
}
