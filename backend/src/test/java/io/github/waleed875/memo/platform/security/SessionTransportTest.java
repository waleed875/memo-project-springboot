package io.github.waleed875.memo.platform.security;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.servlet.ServletContext;
import jakarta.servlet.SessionTrackingMode;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Locale;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;

/** Uses the actual embedded servlet container, not MockMvc cookie simulation. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class SessionTransportTest {
    @Autowired
    ServletContext servletContext;

    @Value("${local.server.port}")
    int port;

    @Test
    void csrfSessionUsesCookiesOnlyAndIgnoresUntrustedForwardingHeaders() throws Exception {
        assertThat(servletContext.getEffectiveSessionTrackingModes())
            .isEqualTo(Set.of(SessionTrackingMode.COOKIE));

        try (HttpClient client = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(10)).build()) {
            HttpRequest request = HttpRequest.newBuilder(
                    URI.create("http://127.0.0.1:" + port + "/api/admin/csrf"))
                .timeout(Duration.ofSeconds(10))
                .header("Forwarded", "for=192.0.2.1;proto=https")
                .header("X-Forwarded-Proto", "https")
                .header("X-Forwarded-For", "192.0.2.1")
                .GET().build();
            HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());
            assertThat(response.statusCode()).isEqualTo(200);
            assertThat(response.body()).contains("\"token\"");
            String cookie = response.headers().allValues("set-cookie").stream()
                .filter(value -> value.startsWith("JSESSIONID="))
                .findFirst().orElseThrow();
            assertThat(cookie.toLowerCase(Locale.ROOT))
                .contains("httponly", "samesite=lax");
            assertThat(response.headers().firstValue("cache-control").orElse(""))
                .contains("no-store");
            // A spoofed HTTPS header must not cause this plain HTTP request
            // to be treated as secure by Spring Security.
            assertThat(response.headers().firstValue("strict-transport-security")).isEmpty();
        }
    }
}
