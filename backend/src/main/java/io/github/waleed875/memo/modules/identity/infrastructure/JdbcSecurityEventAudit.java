package io.github.waleed875.memo.modules.identity.infrastructure;

import io.github.waleed875.memo.modules.identity.application.IdentityReadOnlyException;
import io.github.waleed875.memo.modules.identity.application.IdentityWriteGate;
import io.github.waleed875.memo.modules.identity.application.SecurityEventAudit;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionException;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Best-effort security audit. In read-only mode, keep events in application
 * logs without mutating PostgreSQL. Authentication remains independent of audit
 * persistence, and no credentials or arbitrary descriptions enter fallback logs.
 */
@Component
public class JdbcSecurityEventAudit implements SecurityEventAudit {
    private static final Logger logger = LoggerFactory.getLogger(JdbcSecurityEventAudit.class);
    private final JdbcTemplate jdbc;
    private final IdentityWriteGate gate;
    private final TransactionTemplate transaction;

    public JdbcSecurityEventAudit(JdbcTemplate jdbc, PlatformTransactionManager manager,
            IdentityWriteGate gate) {
        this.jdbc = jdbc;
        this.gate = gate;
        this.transaction = new TransactionTemplate(manager);
        this.transaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    @Override
    public void record(UUID userId, String action, String description) {
        try {
            transaction.executeWithoutResult(status -> {
                gate.requireWritable();
                jdbc.update("""
                    insert into updates.audit_log(user_id, action, description)
                    values (?, ?, ?)
                    """, userId, action, description);
            });
        } catch (IdentityReadOnlyException denied) {
            logger.info("Security audit (read-only): action={}, userId={}", action, userId);
        } catch (DataAccessException | TransactionException ex) {
            logger.warn("Security audit persistence failed: action={}, userId={}, error={}",
                action, userId, ex.getClass().getSimpleName());
        }
    }
}
