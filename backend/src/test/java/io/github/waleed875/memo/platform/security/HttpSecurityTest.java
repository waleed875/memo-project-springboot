package io.github.waleed875.memo.platform.security;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.web.servlet.MockMvc;

/** Proves health visibility and deny-by-default for unfinished API routes. */
@SpringBootTest
@AutoConfigureMockMvc
class HttpSecurityTest {
    @Autowired
    MockMvc mvc;

    @Test
    void livenessProbeIsAccessible() throws Exception {
        mvc.perform(get("/actuator/health/liveness"))
            .andExpect(status().isOk());
    }

    @Test
    void unfinishedBusinessApisAreNotOpen() throws Exception {
        mvc.perform(get("/api/notes"))
            .andExpect(status().is4xxClientError());
    }

    @Test
    void legacySetupAndUpdateReadsRemainDeniedEvenWithAuthenticatedPrincipal() throws Exception {
        for (String path : new String[] {
            "/api/setup/status", "/api/setup/config",
            "/api/updates/health", "/api/updates/public-key",
            "/api/updates/manifest/linux/x64", "/api/admin/updates/health",
            "/packages/ci-test.zip"
        }) {
            mvc.perform(get(path)).andExpect(status().isForbidden());
            mvc.perform(get(path).with(user("ci-admin").roles("ADMIN")))
                .andExpect(status().isForbidden());
        }
    }

    @Test
    void legacySetupAndPublishWritesRemainDeniedWithValidCsrfAndPrincipal() throws Exception {
        for (String path : new String[] {
            "/api/setup/test-connection", "/api/setup/save", "/api/setup/apply-migrations",
            "/api/updates/releases", "/api/updates/releases/1.0.0/publish",
            "/api/updates/installations/check-in",
            "/api/admin/updates/releases", "/api/admin/updates/releases/1.0.0/publish"
        }) {
            mvc.perform(post(path).with(csrf())).andExpect(status().isForbidden());
            mvc.perform(post(path).with(csrf()).with(user("ci-admin").roles("ADMIN")))
                .andExpect(status().isForbidden());
        }
    }
}
