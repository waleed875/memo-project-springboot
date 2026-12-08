package io.github.waleed875.memo.modules.identity.api;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import io.github.waleed875.memo.modules.identity.application.AdminUserStore;
import io.github.waleed875.memo.modules.identity.application.DuplicateAdminUsername;
import io.github.waleed875.memo.modules.identity.application.UserProfile;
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
final class AdminUserControllerTest {
    @Autowired MockMvc mvc;
    @MockitoBean SessionUserResolver sessions;
    @MockitoBean AdminUserStore store;

    private static final UUID ID = UUID.fromString("aaaaaaaa-1111-4444-8888-222222222222");
    private static final UUID ROLE = UUID.fromString("bbbbbbbb-1111-4444-8888-222222222222");

    private void actor(String role) {
        when(sessions.resolve(any(HttpServletRequest.class)))
            .thenReturn(Optional.of(new UserProfile(ID, "tester", "Tester", role)));
    }

    @Test void guestsAreDeniedAndNoAccountsAreReadOrWritten() throws Exception {
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        mvc.perform(get("/api/admin/users")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/admin/roles")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/admin/users").with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content(payload())).andExpect(status().isUnauthorized());
        verifyNoInteractions(store);
    }

    @Test void dataEntryCannotListOrCreateUsers() throws Exception {
        actor("DATA_ENTRY");
        mvc.perform(get("/api/admin/users")).andExpect(status().isForbidden());
        mvc.perform(get("/api/admin/roles")).andExpect(status().isForbidden());
        mvc.perform(post("/api/admin/users").with(csrf())
            .contentType(MediaType.APPLICATION_JSON).content(payload()))
            .andExpect(status().isForbidden());
        verifyNoInteractions(store);
    }

    @Test void mutationRequiresCsrfEvenForAdmin() throws Exception {
        actor("ADMIN");
        mvc.perform(post("/api/admin/users")
            .contentType(MediaType.APPLICATION_JSON).content(payload()))
            .andExpect(status().isForbidden());
        verifyNoInteractions(store);
    }

    @Test void adminCanListAndCreateWithoutExposingPasswordHash() throws Exception {
        actor("ADMIN");
        when(store.listUsers()).thenReturn(List.of(
            new AdminUserStore.UserView(ID, "entry", "Entry User", ROLE,
                "DATA_ENTRY", "مدخل بيانات", true, true)));
        when(store.listRoles()).thenReturn(List.of(
            new AdminUserStore.RoleView(ROLE, "DATA_ENTRY", "مدخل بيانات", true)));
        mvc.perform(get("/api/admin/users"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$[0].roleCode").value("DATA_ENTRY"))
            .andExpect(jsonPath("$[0].mustChangePassword").value(true))
            .andExpect(jsonPath("$[0].passwordHash").doesNotExist());
        mvc.perform(get("/api/admin/roles"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$[0].code").value("DATA_ENTRY"));
        // The real store requires active roles, BCrypt and audit in one transaction.
        when(store.create(any(UUID.class), anyString(), anyString(), any(UUID.class), eq(true), anyString()))
            .thenReturn(UUID.fromString("cccccccc-1111-4444-8888-222222222222"));
        mvc.perform(post("/api/admin/users").with(csrf())
            .contentType(MediaType.APPLICATION_JSON).content(payload()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.message").exists())
            .andExpect(jsonPath("$.password").doesNotExist());
    }

    @Test void editAndResetRequireAdminAndCsrf() throws Exception {
        actor("DATA_ENTRY");
        mvc.perform(put("/api/admin/users/" + ID).with(csrf())
            .contentType(MediaType.APPLICATION_JSON).content(payload())).andExpect(status().isForbidden());
        mvc.perform(post("/api/admin/users/" + ID + "/reset-password").with(csrf())
            .contentType(MediaType.APPLICATION_JSON).content("{\"newPassword\":\"strong-test-password-123\"}"))
            .andExpect(status().isForbidden());
        actor("ADMIN");
        mvc.perform(put("/api/admin/users/" + ID)
            .contentType(MediaType.APPLICATION_JSON).content(payload())).andExpect(status().isForbidden());
        verifyNoInteractions(store);
    }

    @Test void adminCanEditAndReset() throws Exception {
        actor("ADMIN");
        mvc.perform(put("/api/admin/users/" + ID).with(csrf())
            .contentType(MediaType.APPLICATION_JSON).content(payload())).andExpect(status().isNoContent());
        verify(store).edit(eq(ID), eq(ID), eq("Entry User"), eq(ROLE), eq(true), eq(false), startsWith("$2"));
        mvc.perform(post("/api/admin/users/" + ID + "/reset-password").with(csrf())
            .contentType(MediaType.APPLICATION_JSON).content("{\"newPassword\":\"strong-test-password-123\"}"))
            .andExpect(status().isNoContent());
        verify(store).resetPassword(eq(ID), eq(ID), startsWith("$2"));
    }

    @Test void readOnlyMutationReturnsConflictWithoutChangingSession() throws Exception {
        actor("ADMIN");
        when(store.create(any(UUID.class), anyString(), anyString(), any(UUID.class), eq(true), anyString()))
            .thenThrow(new io.github.waleed875.memo.modules.identity.application.IdentityReadOnlyException());
        mvc.perform(post("/api/admin/users").with(csrf())
            .contentType(MediaType.APPLICATION_JSON).content(payload()))
            .andExpect(status().isConflict())
            .andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")))
            .andExpect(jsonPath("$.message").exists());
        mvc.perform(get("/api/admin/users")).andExpect(status().isOk());
    }

    private static String payload() {
        return """
            {"user":{"username":"entry.user","fullName":"Entry User",
            "roleId":"bbbbbbbb-1111-4444-8888-222222222222",
            "isActive":true,"mustChangePassword":false},
            "newPassword":"very-strong-test-password-123"}
            """;
    }
}
