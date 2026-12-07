package io.github.waleed875.memo.modules.reports.api;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import io.github.waleed875.memo.modules.reports.application.*;
import io.github.waleed875.memo.modules.identity.application.UserProfile;
import io.github.waleed875.memo.platform.security.SessionUserResolver;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest @AutoConfigureMockMvc
class ReportCenterControllerTest {
    @Autowired MockMvc mvc;
    @MockitoBean SessionUserResolver sessions;
    @MockitoBean ReportIdentityStore store;
    @MockitoBean io.github.waleed875.memo.modules.masterdata.application.MasterDataWriteGate gate;
    @MockitoBean ReportTableReader reader;
    private final UUID id=UUID.randomUUID();
    private static final String PATH="/api/reports/identity-settings";
    private void actor(String role) {
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.of(new UserProfile(id,"test","Test",role)));
    }
    @Test void catalogAndIdentityRequireSessionAndPreserveLegacyKeys() throws Exception {
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        mvc.perform(get("/api/reports")).andExpect(status().isUnauthorized());
        mvc.perform(get(PATH)).andExpect(status().isUnauthorized());
        for(String role:new String[]{"ADMIN","DATA_ENTRY","REVIEWER","VIEWER"}) {
            actor(role);
            when(store.read(id)).thenReturn(ReportIdentity.defaults());
            mvc.perform(get("/api/reports")).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control","no-store"))
                .andExpect(jsonPath("$[0].key").value("CompanyDetailed"))
                .andExpect(jsonPath("$[0].isCompanyDetailed").value(true))
                .andExpect(jsonPath("$[1].key").value("MemoLogExport"))
                .andExpect(jsonPath("$[2].key").value("Duplicates"));
            mvc.perform(get(PATH)).andExpect(status().isOk())
                .andExpect(jsonPath("$.republicNameArabic").value("الجمهورية العربية السورية"));
        }
    }
    @Test void writesRequireCsrfAdminAndRejectOversizedFieldsOrStaleRevision() throws Exception {
        actor("DATA_ENTRY");
        mvc.perform(put(PATH).with(csrf()).contentType("application/json").content("{}")).andExpect(status().isForbidden());
        actor("ADMIN");
        mvc.perform(put(PATH).contentType("application/json").content("{}")).andExpect(status().isForbidden());
        mvc.perform(put(PATH).with(csrf()).contentType("application/json").content("{\"defaultCity\":\""+"A".repeat(501)+"\"}")).andExpect(status().isBadRequest());
        verifyNoInteractions(store);
        when(store.save(eq(id),any())).thenThrow(new ReportIdentityConflict());
        mvc.perform(put(PATH).with(csrf()).contentType("application/json").content("{\"defaultCity\":\"دمشق\"}")).andExpect(status().isConflict());
    }
}
