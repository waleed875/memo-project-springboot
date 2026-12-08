package io.github.waleed875.memo.modules.notes.api;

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
import java.util.List;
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
class IncompleteIndicatorQueueControllerTest {
    @Autowired MockMvc mvc;
    @MockitoBean SessionUserResolver sessions;
    @MockitoBean MasterDataWriteGate gate;
    @MockitoBean IncompleteIndicatorQueueReader reader;
    @MockitoBean CompleteIndicatorRepository repository;
    private final UUID actor=UUID.randomUUID(), note=UUID.randomUUID(), field=UUID.randomUUID();
    private static final String URL="/api/notes/incomplete-indicators";
    private void role(String role) {
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.of(new UserProfile(actor,"test","Test",role)));
    }
    private String body(int value,String reason) {
        return """
            {"noteId":"%s","fieldId":"%s","value":%d,"expectedUpdatedAt":"2026-12-07T10:00:00","reason":"%s"}
            """.formatted(note,field,value,reason);
    }

    @Test void listRequiresSessionAndOriginalRoles() throws Exception {
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        mvc.perform(get(URL)).andExpect(status().isUnauthorized());
        role("DATA_ENTRY");
        mvc.perform(get(URL)).andExpect(status().isForbidden());
        verifyNoInteractions(reader);
        role("REVIEWER");
        when(reader.search(eq(actor),any())).thenReturn(new IncompleteIndicatorQueueReader.Page(List.of(),0,1,50,1));
        mvc.perform(get(URL)).andExpect(status().isOk()).andExpect(jsonPath("$.totalCount").value(0))
            .andExpect(jsonPath("$.items").isArray());
        verify(reader).search(eq(actor),any());
    }
    @Test void searchIsTrimmedBoundedAndPassedToReader() throws Exception {
        role("REVIEWER");
        when(reader.search(eq(actor),any())).thenReturn(new IncompleteIndicatorQueueReader.Page(List.of(),0,1,50,1));
        mvc.perform(get(URL).param("search","  بند %_  ")).andExpect(status().isOk());
        verify(reader).search(eq(actor),argThat(f->f.search().equals("بند %_")));
        mvc.perform(get(URL).param("search","x".repeat(201))).andExpect(status().isBadRequest());
        verifyNoMoreInteractions(reader);
    }
    @Test void writeRequiresCsrfAuthorizedRoleAndReason() throws Exception {
        role("ADMIN");
        mvc.perform(post(URL+"/complete").contentType(MediaType.APPLICATION_JSON).content(body(1,"")))
            .andExpect(status().isForbidden());
        role("DATA_ENTRY");
        mvc.perform(post(URL+"/complete").with(csrf()).contentType(MediaType.APPLICATION_JSON).content(body(1,"")))
            .andExpect(status().isForbidden());
        role("REVIEWER");
        mvc.perform(post(URL+"/complete").with(csrf()).contentType(MediaType.APPLICATION_JSON).content(body(2,"")))
            .andExpect(status().isBadRequest());
        verifyNoInteractions(repository);
        mvc.perform(post(URL+"/complete").with(csrf()).contentType(MediaType.APPLICATION_JSON).content(body(2,"Test reason")))
            .andExpect(status().isNoContent());
        verify(gate).requireWritable();
        verify(repository).complete(argThat(c->c.noteId().equals(note)&&c.fieldId().equals(field)&&c.value()==2&&c.reason().equals("Test reason")),eq(actor));
    }
    @Test void staleWriteReturnsConflict() throws Exception {
        role("ADMIN");
        doThrow(new NoteDraftEditConflict("تغيرت المذكرة")).when(repository).complete(any(),eq(actor));
        mvc.perform(post(URL+"/complete").with(csrf()).contentType(MediaType.APPLICATION_JSON).content(body(1,"")))
            .andExpect(status().isConflict()).andExpect(jsonPath("$.message").value("تغيرت المذكرة"));
    }
}
