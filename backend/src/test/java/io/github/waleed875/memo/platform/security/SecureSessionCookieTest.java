package io.github.waleed875.memo.platform.security;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Arrays;
import java.util.Locale;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;

/** Verifies the HTTPS cookie setting in the real embedded servlet container.
 * This is not a TLS handshake or a production ingress acceptance test. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = "server.servlet.session.cookie.secure=true")
class SecureSessionCookieTest {
    @Value("${local.server.port}")
    int port;

    @Test
    void secureCookieCannotBeDowngradedByForwardedHeaders() throws Exception {
        try (HttpClient client = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(10)).build()) {
            HttpRequest request = HttpRequest.newBuilder(
                    URI.create("http://127.0.0.1:" + port + "/api/admin/csrf"))
                .timeout(Duration.ofSeconds(10))
                .header("Forwarded", "for=192.0.2.1;proto=http")
                .header("X-Forwarded-Proto", "http")
                .GET().build();
            HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());
            assertThat(response.statusCode()).isEqualTo(200);
            String cookie = response.headers().allValues("set-cookie").stream()
                .filter(value -> value.startsWith("JSESSIONID="))
                .findFirst().orElseThrow();
            assertThat(Arrays.stream(cookie.split(";"))
                .map(value -> value.trim().toLowerCase(Locale.ROOT)).toList())
                .contains("secure", "httponly", "samesite=lax");
            assertThat(response.headers().firstValue("cache-control").orElse(""))
                .contains("no-store");
        }
    }
}
