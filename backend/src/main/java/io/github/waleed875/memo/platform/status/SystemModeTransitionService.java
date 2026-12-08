package io.github.waleed875.memo.platform.status;

import io.github.waleed875.memo.modules.identity.application.SessionProof;
import io.github.waleed875.memo.sharedkernel.identity.MemoRole;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Audited transition boundary for authenticated administration.
 * APP_MODE is always locked before identity rows. Existing guarded writers
 * hold FOR SHARE on the same row until completion.
 */
@Service
public class SystemModeTransitionService {
    public enum Outcome { CHANGED, UNCHANGED, FORBIDDEN, DISABLED, INVALID_MODE, INVALID_STATE }
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final Clock clock;
    private final boolean enabled;
    private final String profile;

    public SystemModeTransitionService(JdbcTemplate jdbc, PlatformTransactionManager manager, Clock clock,
            @Value("${memo.masterdata.writes-enabled:false}") boolean enabled,
            @Value("${memo.masterdata.connection-profile-type:LOCAL}") String profile) {
        this.jdbc = jdbc;
        this.tx = new TransactionTemplate(manager);
        this.clock = clock;
        this.enabled = enabled;
        this.profile = profile;
    }

    private boolean validProof(SessionProof proof) {
        if (proof == null || proof.userId() == null || proof.role() != MemoRole.ADMIN
                || proof.securityStamp() == null || proof.authenticatedAt() == null) return false;
        var now = clock.instant();
        return !now.isBefore(proof.authenticatedAt())
            && !now.isAfter(proof.authenticatedAt().plus(Duration.ofHours(8)));
    }

    public Outcome change(SessionProof proof, String target) {
        if (!validProof(proof)) return Outcome.FORBIDDEN;
        if (!enabled || !"SERVER".equalsIgnoreCase(profile)) return Outcome.DISABLED;
        if (!"SERVER".equals(target) && !"LOCAL_READONLY".equals(target)) return Outcome.INVALID_MODE;
        return tx.execute(status -> {
            String previous = jdbc.query(
                "select value from system.app_settings where key='APP_MODE' for update",
                rs -> rs.next() ? rs.getString(1) : null);
            if (!"SERVER".equalsIgnoreCase(previous) && !"LOCAL_READONLY".equalsIgnoreCase(previous))
                return Outcome.INVALID_STATE;

            LocalDateTime stamp = jdbc.query("""
                select u.updated_at from auth.users u join auth.roles r on r.id=u.role_id
                where u.id=? and u.is_active and not u.is_deleted and not u.must_change_password
                  and r.is_active and r.code='ADMIN' for share of u,r
                """, rs -> rs.next() ? rs.getObject(1, LocalDateTime.class) : null, proof.userId());
            if (!validProof(proof) || !proof.securityStamp().equals(stamp)) return Outcome.FORBIDDEN;
            if (target.equals(previous)) return Outcome.UNCHANGED;

            int updated = jdbc.update("""
                update system.app_settings set value=?, updated_at=now() where key='APP_MODE'
                """, target);
            if (updated != 1) throw new IllegalStateException("APP_MODE row disappeared during transition");
            jdbc.update("""
                insert into updates.audit_log(user_id,action,description) values (?,'SYSTEM_MODE_CHANGED',?)
                """, proof.userId(), previous + " -> " + target);
            return Outcome.CHANGED;
        });
    }
}
