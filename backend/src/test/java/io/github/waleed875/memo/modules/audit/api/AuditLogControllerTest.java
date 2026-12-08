package io.github.waleed875.memo.modules.audit.api;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import io.github.waleed875.memo.modules.audit.application.*;
import io.github.waleed875.memo.modules.identity.application.UserProfile;
import io.github.waleed875.memo.platform.security.SessionUserResolver;
import jakarta.servlet.http.HttpServletRequest;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest @AutoConfigureMockMvc
class AuditLogControllerTest {
    @Autowired MockMvc mvc;
    @MockitoBean SessionUserResolver sessions;
    @MockitoBean AuditLogReader reader;
    private final UUID admin=UUID.randomUUID();
    private void actor(String role) {
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.of(new UserProfile(admin,"test","Test",role)));
    }
    @Test void onlyAdminCanReadAndWriteRoutesStayDenied() throws Exception {
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        for(String path:List.of("/api/admin/audit-logs","/api/admin/audit-actions"))
            mvc.perform(get(path)).andExpect(status().isUnauthorized());
        for(String role:List.of("DATA_ENTRY","REVIEWER","VIEWER")){
            actor(role);
            for(String path:List.of("/api/admin/audit-logs","/api/admin/audit-actions"))
                mvc.perform(get(path)).andExpect(status().isForbidden());
        }
        actor("ADMIN");
        mvc.perform(delete("/api/admin/audit-logs/1").with(org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf()))
            .andExpect(status().isForbidden());
        verifyNoInteractions(reader);
    }
    @Test void invalidFiltersNeverReachReader() throws Exception {
        actor("ADMIN");
        mvc.perform(get("/api/admin/audit-logs").param("from","bad")).andExpect(status().isBadRequest());
        mvc.perform(get("/api/admin/audit-logs").param("from","2026-12-01").param("to","2026-11-30")).andExpect(status().isBadRequest());
        mvc.perform(get("/api/admin/audit-logs").param("duplicateClassification","UNKNOWN")).andExpect(status().isBadRequest());
        mvc.perform(get("/api/admin/audit-logs").param("userId","not-uuid")).andExpect(status().isBadRequest());
        verifyNoInteractions(reader);
    }
    @Test void validFiltersAndStringBigintIdPreservePageAndSafeShape() throws Exception {
        actor("ADMIN");
        UUID company=UUID.randomUUID();
        when(reader.search(eq(admin),any())).thenAnswer(inv->{
            AuditLogFilter f=inv.getArgument(1);
            return new AuditLogPage(List.of(new AuditLogPage.Item("9007199254740993",admin,"test","COMPANY_RESEND","core","notes",null,
                "إعادة إرسال",LocalDateTime.of(2026,11,30,23,59),null,"0012","شركة")),1,1,f.pageSize(),1);
        });
        mvc.perform(get("/api/admin/audit-logs").param("companyId",company.toString())
                .param("noteNumber","00-12").param("duplicateClassification","COMPANY_RESEND")
                .param("pageNumber","-9").param("pageSize","999").param("tableName","core.notes"))
            .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"))
            .andExpect(jsonPath("$.items[0].id").value("9007199254740993"))
            .andExpect(jsonPath("$.items[0].noteNumber").value("0012"))
            .andExpect(jsonPath("$.items[0].newValue").doesNotExist())
            .andExpect(jsonPath("$.items[0].oldValue").doesNotExist())
            .andExpect(jsonPath("$.pageSize").value(200));
        verify(reader).search(eq(admin),argThat(f->company.equals(f.companyId())&&f.noteNumber().equals("0012")&&f.pageNumber()==1&&f.tableName().equals("core.notes")));
        when(reader.actions(admin)).thenReturn(List.of("COMPANY_RESEND","CREATE_NOTE"));
        mvc.perform(get("/api/admin/audit-actions")).andExpect(status().isOk()).andExpect(jsonPath("$[0]").value("COMPANY_RESEND"));
    }
}
