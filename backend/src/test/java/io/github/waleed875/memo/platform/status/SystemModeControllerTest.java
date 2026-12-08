package io.github.waleed875.memo.platform.status;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import io.github.waleed875.memo.modules.identity.application.SessionProof;
import io.github.waleed875.memo.modules.identity.application.UserAccountLookup;
import io.github.waleed875.memo.modules.identity.domain.UserAccount;
import io.github.waleed875.memo.platform.security.SessionUserResolver;
import io.github.waleed875.memo.sharedkernel.identity.MemoRole;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.ResultSetExtractor;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = {
    "memo.masterdata.writes-enabled=true",
    "memo.masterdata.connection-profile-type=SERVER"
})
@AutoConfigureMockMvc
class SystemModeControllerTest {
    @Autowired MockMvc mvc;
    @MockitoBean UserAccountLookup accounts;
    @MockitoBean JdbcTemplate jdbc;
    @MockitoBean SystemModeTransitionService transitions;

    private MockHttpSession session(MemoRole role) {
        UUID id = UUID.randomUUID();
        LocalDateTime stamp = LocalDateTime.of(2026, 11, 1, 12, 0);
        when(accounts.findActiveById(id)).thenReturn(Optional.of(
            new UserAccount(id, "test", "Test", "stored", role, false, stamp)));
        var session = new MockHttpSession();
        session.setAttribute(SessionUserResolver.SESSION_KEY,
            new SessionProof(id, role, stamp, Instant.now().minusSeconds(5)));
        return session;
    }

    @Test void serverDeploymentReportsCapabilityAndDelegatesBothDirections() throws Exception {
        var admin = session(MemoRole.ADMIN);
        when(jdbc.query(eq("select value from system.app_settings where key = 'APP_MODE'"),
            org.mockito.ArgumentMatchers.<ResultSetExtractor<String>>any())).thenReturn("SERVER", "LOCAL_READONLY");
        when(transitions.change(any(SessionProof.class), eq("LOCAL_READONLY")))
            .thenReturn(SystemModeTransitionService.Outcome.CHANGED);
        when(transitions.change(any(SessionProof.class), eq("SERVER")))
            .thenReturn(SystemModeTransitionService.Outcome.CHANGED);
        mvc.perform(get("/api/admin/system-mode").session(admin))
            .andExpect(status().isOk()).andExpect(jsonPath("$.mode").value("SERVER"))
            .andExpect(jsonPath("$.canSwitch").value(true));
        mvc.perform(post("/api/admin/system-mode").session(admin).with(csrf())
            .contentType(MediaType.APPLICATION_JSON).content("{\"mode\":1}"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.mode").value("LOCAL_READONLY"))
            .andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")));
        mvc.perform(get("/api/admin/system-mode").session(admin))
            .andExpect(status().isOk()).andExpect(jsonPath("$.mode").value("LOCAL_READONLY"))
            .andExpect(jsonPath("$.canSwitch").value(true));
        mvc.perform(post("/api/admin/system-mode").session(admin).with(csrf())
            .contentType(MediaType.APPLICATION_JSON).content("{\"mode\":0}"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.mode").value("SERVER"));
        var proof = (SessionProof) admin.getAttribute(SessionUserResolver.SESSION_KEY);
        verify(transitions).change(proof, "LOCAL_READONLY");
        verify(transitions).change(proof, "SERVER");
    }

    @Test void rejectsInvalidValuesMissingCsrfAndNonAdminBeforeTransition() throws Exception {
        var admin = session(MemoRole.ADMIN);
        var reviewer = session(MemoRole.REVIEWER);
        for (String invalid : new String[]{"{}", "{\"mode\":2}", "{\"mode\":\"0\"}", "{\"mode\":0.5}", "{\"mode\":null}"}) {
            mvc.perform(post("/api/admin/system-mode").session(admin).with(csrf())
                .contentType(MediaType.APPLICATION_JSON).content(invalid))
                .andExpect(status().isBadRequest());
        }
        mvc.perform(post("/api/admin/system-mode").session(admin)
            .contentType(MediaType.APPLICATION_JSON).content("{\"mode\":1}"))
            .andExpect(status().isForbidden());
        mvc.perform(post("/api/admin/system-mode").session(reviewer).with(csrf())
            .contentType(MediaType.APPLICATION_JSON).content("{\"mode\":1}"))
            .andExpect(status().isForbidden());
        verifyNoInteractions(transitions);
    }

    @Test void invalidStoredModeAndDatabaseErrorsAreSafe() throws Exception {
        var admin = session(MemoRole.ADMIN);
        when(jdbc.query(eq("select value from system.app_settings where key = 'APP_MODE'"),
            org.mockito.ArgumentMatchers.<ResultSetExtractor<String>>any())).thenReturn("UNKNOWN");
        mvc.perform(get("/api/admin/system-mode").session(admin))
            .andExpect(status().isOk()).andExpect(jsonPath("$.mode").value("LOCAL_READONLY"))
            .andExpect(jsonPath("$.canSwitch").value(false));
        when(transitions.change(any(SessionProof.class), eq("SERVER")))
            .thenReturn(SystemModeTransitionService.Outcome.INVALID_STATE)
            .thenThrow(new DataAccessResourceFailureException("private connection data"));
        mvc.perform(post("/api/admin/system-mode").session(admin).with(csrf())
            .contentType(MediaType.APPLICATION_JSON).content("{\"mode\":0}"))
            .andExpect(status().isConflict());
        mvc.perform(post("/api/admin/system-mode").session(admin).with(csrf())
            .contentType(MediaType.APPLICATION_JSON).content("{\"mode\":0}"))
            .andExpect(status().isServiceUnavailable())
            .andExpect(content().string(org.hamcrest.Matchers.not(
                org.hamcrest.Matchers.containsString("private connection data"))));
    }
}
