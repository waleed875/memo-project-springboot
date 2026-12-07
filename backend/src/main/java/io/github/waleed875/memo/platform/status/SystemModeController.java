package io.github.waleed875.memo.platform.status;

import io.github.waleed875.memo.platform.security.SessionUserResolver;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** Reports the configured mode. Switching stays closed until all write paths enforce it. */
@RestController
public final class SystemModeController {
    private final SessionUserResolver sessions;
    private final JdbcTemplate jdbc;
    private final boolean writesEnabled;
    private final String profileType;

    public SystemModeController(SessionUserResolver sessions, JdbcTemplate jdbc,
            @Value("${memo.masterdata.writes-enabled:false}") boolean writesEnabled,
            @Value("${memo.masterdata.connection-profile-type:LOCAL}") String profileType) {
        this.sessions = sessions;
        this.jdbc = jdbc;
        this.writesEnabled = writesEnabled;
        this.profileType = profileType;
    }

    @GetMapping("/api/admin/system-mode")
    public ResponseEntity<Map<String, String>> mode(HttpServletRequest request) {
        var actor = sessions.resolve(request);
        if (actor.isEmpty())
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).cacheControl(CacheControl.noStore()).build();
        if (!"ADMIN".equals(actor.get().role()))
            return ResponseEntity.status(HttpStatus.FORBIDDEN).cacheControl(CacheControl.noStore()).build();

        String mode = "LOCAL_READONLY";
        // Match the existing master-data gate: no implicit write permission for missing or invalid settings.
        if (writesEnabled && "SERVER".equalsIgnoreCase(profileType)) {
            String stored = jdbc.query("select value from system.app_settings where key = 'APP_MODE'",
                rs -> rs.next() ? rs.getString(1) : null);
            if ("SERVER".equalsIgnoreCase(stored)) mode = "SERVER";
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("mode", mode));
    }

    @ExceptionHandler(DataAccessException.class)
    ResponseEntity<Void> unavailable() {
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).cacheControl(CacheControl.noStore()).build();
    }
}
