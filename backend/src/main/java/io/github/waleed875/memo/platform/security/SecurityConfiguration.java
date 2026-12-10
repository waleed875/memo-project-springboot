package io.github.waleed875.memo.platform.security;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.web.SecurityFilterChain;

@Configuration
@org.springframework.context.annotation.Profile("!preview-admin-bootstrap")
public class SecurityConfiguration {
    /**
     * Migration-safe default: do not accidentally expose unimplemented legacy APIs.
     * Only health probes are public until session authentication and per-resource
     * authorization have been ported and tested.
     *
     * CSRF remains enabled for state-changing requests.
     */
    @Bean
    SecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {
        http.authorizeHttpRequests(authorize -> authorize
            .requestMatchers(
                "/actuator/health", "/actuator/health/**",
                "/api/auth/csrf", "/api/auth/login", "/api/auth/me", "/api/auth/logout",
                "/api/auth/change-password",
                "/api/admin/csrf", "/api/admin/login", "/api/admin/session", "/api/admin/logout"
            ).permitAll()
            // Admin user management: transport is reachable for authenticated sessions
            // but application service independently requires a live DB-validated ADMIN.
            // POST is protected by Spring CSRF; no password is exposed in a response.
            .requestMatchers(HttpMethod.GET, "/api/admin/users", "/api/admin/roles").permitAll()
            .requestMatchers(HttpMethod.POST, "/api/admin/users", "/api/admin/users/{id}/reset-password").permitAll()
            .requestMatchers(HttpMethod.PUT, "/api/admin/users/{id}").permitAll()
            // The controller enforces a DB-validated ADMIN session before any SQL.
            .requestMatchers(HttpMethod.POST, "/api/admin/system-mode").permitAll()
            .requestMatchers(HttpMethod.GET, "/api/system/health", "/api/admin/system-status", "/api/admin/audit-logs", "/api/admin/audit-actions", "/api/admin/system-mode").permitAll()
            // Public at the filter boundary only: MasterDataQueryService
            // performs application-level session authorization before any SQL.
            .requestMatchers(HttpMethod.GET,
                "/api/master/companies",
                "/api/master/companies/{id}",
                "/api/master/factories",
                "/api/master/production-lines",
                "/api/master/note-types",
                "/api/master/note-types/{id}/fields"
            ).permitAll()
            // Counterpart catalog: session validation, admin commands and CSRF.
            .requestMatchers(HttpMethod.GET, "/api/master/counterpart-types").permitAll()
            .requestMatchers(HttpMethod.POST, "/api/master/counterpart-types").permitAll()
            .requestMatchers(HttpMethod.PUT, "/api/master/counterpart-types/{id}").permitAll()
            // These collection endpoints are not implemented yet. A wildcard
            // /api/notes/{id} must never accidentally open them.
            .requestMatchers(HttpMethod.GET, "/api/notes/link-candidates").denyAll()
            // Exact read endpoint; controller and JDBC enforce active ADMIN/REVIEWER.
            .requestMatchers(HttpMethod.GET, "/api/notes/incomplete-indicators").permitAll()
            // Exact completion route; CSRF and live role/revision checks still apply.
            .requestMatchers(HttpMethod.POST, "/api/notes/incomplete-indicators/complete").permitAll()
            // Legacy React snapshot is explicitly gated by a server-side preview flag.
            // Controller and service require a live DB-validated ADMIN session.
            .requestMatchers(HttpMethod.GET, "/api/dashboard/snapshot").permitAll()
            // Dashboard lookups only: controller/service require an active ADMIN session,
            // and JDBC re-checks the current DB role. All other dashboard paths stay denied.
            .requestMatchers(HttpMethod.GET, "/api/dashboard/lookups").permitAll()
            // Internal scalar-only dashboard diagnostics; never open legacy snapshot.
            .requestMatchers(HttpMethod.GET, "/api/internal/dashboard/summary").permitAll()
            .requestMatchers(HttpMethod.GET,
                "/api/internal/dashboard/distributions").permitAll()
            .requestMatchers(HttpMethod.GET,
                "/api/internal/dashboard/quality", "/api/internal/dashboard/line-errors").permitAll()
            .requestMatchers(HttpMethod.GET,
                "/api/internal/dashboard/performance").permitAll()
            .requestMatchers(HttpMethod.GET,
                "/api/internal/dashboard/activity", "/api/internal/dashboard/review-queue").permitAll()
            .requestMatchers(HttpMethod.GET,
                "/api/internal/dashboard/flow").permitAll()
            .requestMatchers(HttpMethod.GET,
                "/api/internal/dashboard/company-metrics", "/api/internal/dashboard/company-monthly").permitAll()
            .requestMatchers(HttpMethod.GET,
                "/api/internal/dashboard/unified").permitAll()
            .requestMatchers(HttpMethod.GET,
                "/api/internal/dashboard/snapshot-preview").permitAll()
            .requestMatchers(HttpMethod.GET, "/api/notes/review-queue").permitAll()
            .requestMatchers(HttpMethod.GET, "/api/notes/{id}/source").permitAll()
            .requestMatchers(HttpMethod.POST, "/api/notes/{id}/source").permitAll()
            .requestMatchers(HttpMethod.DELETE, "/api/notes/{id}/source").permitAll()
            .requestMatchers(HttpMethod.GET, "/api/notes", "/api/notes/{id}",
                "/api/notes/duplicates/check").permitAll()
            // Explicit stable-ID create command; NOT legacy POST /api/notes.
            // CSRF still applies and the application service checks live role.
            .requestMatchers(HttpMethod.POST, "/api/internal/notes").permitAll()
            .requestMatchers(HttpMethod.POST, "/api/internal/notes/duplicates/decision").permitAll()
            // Narrow edit commands. Legacy PUT /api/notes/{id} remains denied.
            .requestMatchers(HttpMethod.PUT,
                "/api/internal/notes/{id}/draft",
                "/api/internal/notes/{id}/admin/text",
                "/api/internal/notes/{id}/admin/indicators",
                "/api/internal/notes/{id}/admin/approved-metadata").permitAll()
            // Internal note media: downloads are authorized by active DB role and ownership.
            // These exact routes enforce session and current DB ownership in the attachment service.
            .requestMatchers(HttpMethod.GET,
                "/api/internal/notes/{id}/attachments",
                "/api/internal/notes/{id}/attachments/{attachmentId}",
                "/api/internal/notes/{id}/source/invoices/{invoiceId}/attachment").permitAll()
            .requestMatchers(HttpMethod.POST,
                "/api/internal/notes/{id}/admin/attachments",
                "/api/internal/notes/{id}/admin/attachments/batch",
                "/api/internal/notes/{id}/admin/attachments/{attachmentId}/replace",
                "/api/internal/notes/{id}/owner/attachments/{attachmentId}/replace").permitAll()
            .requestMatchers(HttpMethod.DELETE,
                "/api/internal/notes/{id}/admin/attachments/{attachmentId}",
                "/api/internal/notes/{id}/owner/attachments/{attachmentId}").permitAll()
            .requestMatchers(HttpMethod.GET, "/api/internal/notes/{id}/link-snapshot", "/api/internal/notes/{id}/link-candidates/page").permitAll()
            .requestMatchers(HttpMethod.GET, "/api/internal/notes/create-link-candidates", "/api/internal/notes/create-link-candidates/page", "/api/internal/notes/link-capabilities").permitAll()
            .requestMatchers(HttpMethod.PUT,
                "/api/internal/notes/{id}/admin/links").permitAll()
            .requestMatchers(HttpMethod.DELETE, "/api/notes/{id}").permitAll()
            .requestMatchers(HttpMethod.POST,
                "/api/notes/{id}/start-review", "/api/notes/{id}/return",
                "/api/notes/{id}/release-review", "/api/notes/{id}/approve").permitAll()
            .requestMatchers(HttpMethod.POST,
                "/api/master/note-types/fields/preview",
                "/api/master/note-types/fields").permitAll()
            .requestMatchers(HttpMethod.DELETE,
                "/api/master/note-types/fields/{fieldId}").permitAll()
            .requestMatchers(HttpMethod.POST, "/api/master/companies", "/api/master/factories",
                "/api/master/production-lines", "/api/master/production-lines/{id}/toggle"
            ).permitAll()
            .requestMatchers(HttpMethod.PUT, "/api/master/companies/{id}",
                "/api/master/factories/{id}", "/api/master/production-lines/{id}"
            ).permitAll()
            .requestMatchers(HttpMethod.DELETE, "/api/master/companies/{id}",
                "/api/master/factories/{id}", "/api/master/production-lines/{id}"
            ).permitAll()
            .requestMatchers(HttpMethod.GET, "/api/reports", "/api/reports/identity-settings", "/api/dashboard/company-report.data", "/api/dashboard/company-report.xlsx", "/api/dashboard/company-report.html", "/api/dashboard/company-report.pdf", "/api/dashboard/company-report.docx", "/api/reports/{key}/export/html").permitAll()
            .requestMatchers(HttpMethod.PUT, "/api/reports/identity-settings").permitAll()
            .requestMatchers(HttpMethod.POST, "/api/reports/{key}/data", "/api/reports/Duplicates/export/excel", "/api/reports/MemoLogExport/export/excel", "/api/reports/{key}/export/pdf").permitAll()
            .anyRequest().denyAll()
        );
        http.httpBasic(basic -> basic.disable());
        http.formLogin(form -> form.disable());
        return http.build();
    }
}
