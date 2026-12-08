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
public class JdbcAdminUserStore implements AdminUserStore {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final io.github.waleed875.memo.modules.identity.application.IdentityWriteGate gate;

    public JdbcAdminUserStore(JdbcTemplate jdbc, PlatformTransactionManager manager,
            io.github.waleed875.memo.modules.identity.application.IdentityWriteGate gate) {
        this.jdbc = jdbc;
        this.gate = gate;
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

    // Serialize account mutations, and re-check the acting administrator inside
    // the same transaction. This prevents two concurrent demotions from leaving
    // no active administrator. No session stamp is ever returned to the client.
    private void lockAndAuthorize(UUID actorId) {
        // Global lock order: APP_MODE, then business/identity locks.
        gate.requireWritable();
        jdbc.execute("lock table auth.users in share row exclusive mode");
        Boolean allowed = jdbc.queryForObject("""
            select exists(select 1 from auth.users u join auth.roles r on r.id=u.role_id
            where u.id=? and u.is_active and not u.is_deleted and not u.must_change_password
              and r.is_active and r.code='ADMIN')
            """, Boolean.class, actorId);
        if (!Boolean.TRUE.equals(allowed)) {
            throw new io.github.waleed875.memo.modules.identity.application.AdminOnlyOperation();
        }
    }

    private String activeRole(UUID roleId) {
        String role = jdbc.query("select code from auth.roles where id=? and is_active",
            rs -> rs.next() ? rs.getString(1) : null, roleId);
        if (role == null || !List.of("ADMIN", "DATA_ENTRY", "REVIEWER", "VIEWER").contains(role)) {
            throw new InvalidAdminUser("الدور المحدد غير صالح أو غير نشط.");
        }
        return role;
    }

    private void protectLastAdmin(UUID target, boolean remainsUsableAdmin) {
        if (remainsUsableAdmin) return;
        Long others = jdbc.queryForObject("""
            select count(*) from auth.users u join auth.roles r on r.id=u.role_id
            where u.id<>? and u.is_active and not u.is_deleted and not u.must_change_password
              and r.is_active and r.code='ADMIN'
            """, Long.class, target);
        Boolean targetAdmin = jdbc.queryForObject("""
            select exists(select 1 from auth.users u join auth.roles r on r.id=u.role_id
            where u.id=? and u.is_active and not u.is_deleted and not u.must_change_password
              and r.is_active and r.code='ADMIN')
            """, Boolean.class, target);
        if (Boolean.TRUE.equals(targetAdmin) && (others == null || others == 0)) {
            throw new InvalidAdminUser("لا يمكن تعطيل أو تغيير صلاحية آخر مدير قادر على تسجيل الدخول.");
        }
    }

    @Override public void edit(UUID actorId, UUID id, String fullName, UUID roleId,
                              boolean active, boolean mustChangePassword, String hash) {
        tx.executeWithoutResult(status -> {
            lockAndAuthorize(actorId);
            String role = activeRole(roleId);
            // Never clear a forced password rotation through the administration form.
            Boolean existingRotation = jdbc.query("select must_change_password from auth.users where id=? and not is_deleted",
                rs -> rs.next() ? rs.getBoolean(1) : null, id);
            if (existingRotation == null) throw new InvalidAdminUser("المستخدم غير موجود.");
            boolean rotation = existingRotation || mustChangePassword || hash != null;
            protectLastAdmin(id, active && "ADMIN".equals(role) && !rotation);
            int changed = jdbc.update("""
                update auth.users set full_name=?, role_id=?, is_active=?,
                  must_change_password=?, password_hash=coalesce(?,password_hash),
                  updated_at=greatest(clock_timestamp()::timestamp,updated_at+interval '1 millisecond')
                where id=? and not is_deleted
                """, fullName, roleId, active, rotation, hash, id);
            if (changed != 1) throw new InvalidAdminUser("المستخدم غير موجود.");
            jdbc.update("""
                insert into audit.logs (user_id,action_type,record_id,description)
                values (?,'USER_UPDATED',?,'Administrator updated user account')
                """, actorId, id);
        });
    }

    @Override public void resetPassword(UUID actorId, UUID id, String hash) {
        tx.executeWithoutResult(status -> {
            lockAndAuthorize(actorId);
            protectLastAdmin(id, false);
            int changed = jdbc.update("""
                update auth.users set password_hash=?, must_change_password=true,
                  updated_at=greatest(clock_timestamp()::timestamp,updated_at+interval '1 millisecond')
                where id=? and not is_deleted
                """, hash, id);
            if (changed != 1) throw new InvalidAdminUser("المستخدم غير موجود.");
            jdbc.update("""
                insert into audit.logs (user_id,action_type,record_id,description)
                values (?,'USER_PASSWORD_RESET',?,'Administrator reset user password')
                """, actorId, id);
        });
    }

    @Override public UUID create(
        UUID actorId, String username, String fullName,
        UUID roleId, boolean active, String bcryptHash
    ) {
        return tx.execute(status -> {
            lockAndAuthorize(actorId);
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
