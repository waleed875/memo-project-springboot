package io.github.waleed875.memo.platform.status;

import io.github.waleed875.memo.modules.identity.application.SessionProof;
import io.github.waleed875.memo.platform.security.SessionUserResolver;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.TransactionException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** Live ADMIN only; switching delegates to the audited transaction boundary. */
@RestController
public final class SystemModeController {
    private final SessionUserResolver sessions;
    private final JdbcTemplate jdbc;
    private final SystemModeTransitionService transitions;
    private final boolean writesEnabled;
    private final String profileType;

    public SystemModeController(SessionUserResolver sessions, JdbcTemplate jdbc,
            SystemModeTransitionService transitions,
            @Value("${memo.masterdata.writes-enabled:false}") boolean writesEnabled,
            @Value("${memo.masterdata.connection-profile-type:LOCAL}") String profileType) {
        this.sessions = sessions;
        this.jdbc = jdbc;
        this.transitions = transitions;
        this.writesEnabled = writesEnabled;
        this.profileType = profileType;
    }

    @GetMapping("/api/admin/system-mode")
    public ResponseEntity<Map<String, Object>> mode(HttpServletRequest request) {
        var actor = sessions.resolve(request);
        if (actor.isEmpty())
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).cacheControl(CacheControl.noStore()).build();
        if (!"ADMIN".equals(actor.get().role()))
            return ResponseEntity.status(HttpStatus.FORBIDDEN).cacheControl(CacheControl.noStore()).build();

        String mode = "LOCAL_READONLY";
        boolean canSwitch = false;
        if (writesEnabled && "SERVER".equalsIgnoreCase(profileType)) {
            String stored = jdbc.query("select value from system.app_settings where key = 'APP_MODE'",
                rs -> rs.next() ? rs.getString(1) : null);
            if ("SERVER".equalsIgnoreCase(stored)) mode = "SERVER";
            canSwitch = "SERVER".equalsIgnoreCase(stored) || "LOCAL_READONLY".equalsIgnoreCase(stored);
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(Map.of("mode", mode, "canSwitch", canSwitch));
    }

    @PostMapping("/api/admin/system-mode")
    public ResponseEntity<Map<String, String>> change(HttpServletRequest request,
            @RequestBody Map<String, Object> body) {
        var actor = sessions.resolve(request);
        if (actor.isEmpty()) return error(HttpStatus.UNAUTHORIZED, "يلزم تسجيل الدخول.");
        if (!"ADMIN".equals(actor.get().role())) return error(HttpStatus.FORBIDDEN, "العملية متاحة للمدير فقط.");
        if (!writesEnabled || !"SERVER".equalsIgnoreCase(profileType))
            return error(HttpStatus.FORBIDDEN, "التبديل غير متاح في إعدادات النشر الحالية.");
        Object raw = body.get("mode");
        if (!(raw instanceof Integer value) || (value != 0 && value != 1))
            return error(HttpStatus.BAD_REQUEST, "وضع التشغيل غير صالح.");
        var session = request.getSession(false);
        if (session == null || !(session.getAttribute(SessionUserResolver.SESSION_KEY) instanceof SessionProof proof)
                || !actor.get().id().equals(proof.userId()))
            return error(HttpStatus.UNAUTHORIZED, "يلزم تسجيل الدخول.");
        String target = value == 0 ? "SERVER" : "LOCAL_READONLY";
        return switch (transitions.change(proof, target)) {
            case CHANGED, UNCHANGED -> ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(Map.of("mode", target));
            case FORBIDDEN, DISABLED -> error(HttpStatus.FORBIDDEN, "لا يمكن تغيير وضع التشغيل بهذه الجلسة أو الإعدادات.");
            case INVALID_MODE -> error(HttpStatus.BAD_REQUEST, "وضع التشغيل غير صالح.");
            case INVALID_STATE -> error(HttpStatus.CONFLICT, "إعداد وضع التشغيل مفقود أو غير صالح.");
        };
    }

    private ResponseEntity<Map<String, String>> error(HttpStatus status, String message) {
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(Map.of("message", message));
    }

    @ExceptionHandler({DataAccessException.class, TransactionException.class})
    ResponseEntity<Map<String, String>> unavailable() {
        return error(HttpStatus.SERVICE_UNAVAILABLE, "تعذر التحقق من وضع التشغيل أو تغييره.");
    }
}
