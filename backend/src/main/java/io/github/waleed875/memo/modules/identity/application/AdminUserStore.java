package io.github.waleed875.memo.modules.identity.application;

import java.util.List;
import java.util.UUID;

/** Persistence port for administrator-only user queries and account creation. */
public interface AdminUserStore {
    List<UserView> listUsers();
    List<RoleView> listRoles();

    /** Atomically creates user with an active allowed role and audit event. */
    UUID create(UUID actorId, String username, String fullName, UUID roleId,
                boolean active, String bcryptHash);

    void edit(UUID actorId, UUID id, String fullName, UUID roleId,
              boolean active, boolean mustChangePassword, String bcryptHash);
    void resetPassword(UUID actorId, UUID id, String bcryptHash);

    record UserView(
        UUID id, String username, String fullName, UUID roleId,
        String roleCode, String roleNameAr, boolean isActive,
        boolean mustChangePassword
    ) {}
    record RoleView(UUID id, String code, String nameAr, boolean isActive) {}
}
