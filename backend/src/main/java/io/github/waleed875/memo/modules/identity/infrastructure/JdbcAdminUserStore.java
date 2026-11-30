package io.github.waleed875.memo.modules.identity.infrastructure;

import io.github.waleed875.memo.modules.identity.application.AdminUserStore;
import io.github.waleed875.memo.modules.identity.application.DuplicateAdminUsername;
import io.github.waleed875.memo.modules.identity.application.InvalidAdminUser;
import java.util.List;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** PostgreSQL 001-070 backed account management; no schema changes. */
@Repository
public final class JdbcAdminUserStore implements AdminUserStore {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;

    public JdbcAdminUserStore(JdbcTemplate jdbc, PlatformTransactionManager manager) {
        this.jdbc = jdbc;
        this.tx = new TransactionTemplate(manager);
    }

    @Override public List<UserView> listUsers() {
        return jdbc.query("""
            select u.id, u.username, u.full_name, u.role_id, r.code,
                   r.name_ar, u.is_active, u.must_change_password
            from auth.users u join auth.roles r on r.id = u.role_id
            where u.is_deleted = false
            order by lower(u.username), u.id
            """, (rs, row) -> new UserView(
            rs.getObject("id", UUID.class), rs.getString("username"),
            rs.getString("full_name"), rs.getObject("role_id", UUID.class),
            rs.getString("code"), rs.getString("name_ar"),
            rs.getBoolean("is_active"), rs.getBoolean("must_change_password")
        ));
    }

    @Override public List<RoleView> listRoles() {
        return jdbc.query("""
            select id, code, name_ar, is_active from auth.roles
            where is_active = true order by code
            """, (rs, row) -> new RoleView(
            rs.getObject("id", UUID.class), rs.getString("code"),
            rs.getString("name_ar"), rs.getBoolean("is_active")
        ));
    }

    @Override public UUID create(
        UUID actorId, String username, String fullName,
        UUID roleId, boolean active, String bcryptHash
    ) {
        return tx.execute(status -> {
            String role = jdbc.query("""
                select code from auth.roles where id = ? and is_active = true
                """, rs -> rs.next() ? rs.getString(1) : null, roleId);
            if (role == null || !List.of("ADMIN", "DATA_ENTRY", "REVIEWER", "VIEWER").contains(role)) {
                throw new InvalidAdminUser("الدور المحدد غير صالح أو غير نشط.");
            }
            UUID id = UUID.randomUUID();
            try {
                jdbc.update("""
                    insert into auth.users
                    (id, username, password_hash, full_name, role_id,
                     is_active, is_deleted, must_change_password)
                    values (?, ?, ?, ?, ?, ?, false, true)
                    """, id, username, bcryptHash, fullName, roleId, active);
            } catch (DuplicateKeyException duplicate) {
                throw new DuplicateAdminUsername();
            }
            jdbc.update("""
                insert into audit.logs (user_id, action_type, record_id, description)
                values (?, 'USER_CREATED', ?, 'Administrator created a user account')
                """, actorId, id);
            return id;
        });
    }
}
