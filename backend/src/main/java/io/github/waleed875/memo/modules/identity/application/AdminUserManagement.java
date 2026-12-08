package io.github.waleed875.memo.modules.identity.application;

import io.github.waleed875.memo.modules.identity.domain.PasswordPolicy;
import java.util.List;
import java.util.UUID;

/**
 * Framework-free use case for admin user provisioning. Never returns hashes,
 * passwords, or other credentials to the caller.
 */
public final class AdminUserManagement {
    private final AdminUserStore users;
    private final PasswordHasher hasher;

    public AdminUserManagement(AdminUserStore users, PasswordHasher hasher) {
        this.users = users;
        this.hasher = hasher;
    }

    public List<AdminUserStore.UserView> listUsers(UserProfile actor) {
        requireAdmin(actor);
        return users.listUsers();
    }

    public List<AdminUserStore.RoleView> listRoles(UserProfile actor) {
        requireAdmin(actor);
        return users.listRoles();
    }

    public UUID create(UserProfile actor, NewUserRequest request) {
        requireAdmin(actor);
        if (request == null || request.roleId() == null) {
            throw new InvalidAdminUser("بيانات المستخدم والدور مطلوبة.");
        }
        String username = request.username() == null ? "" : request.username().trim().toLowerCase(java.util.Locale.ROOT);
        String fullName = request.fullName() == null ? "" : request.fullName().trim();
        if (!username.matches("[\\p{L}\\p{N}][\\p{L}\\p{M}\\p{N}._-]{2,99}") || fullName.isBlank() || fullName.length() > 255) {
            throw new InvalidAdminUser("اسم المستخدم يجب أن يتكون من 3-100 محارف (حروف أو أرقام، ويمكن استخدام النقطة والشرطة والشرطة السفلية)، والاسم الكامل مطلوب.");
        }
        // Never allow a UI-supplied mustChangePassword=false to skip initial rotation.
        return users.create(actor.id(), username, fullName, request.roleId(),
            request.isActive(), encode(request.newPassword()));
    }

    public void edit(UserProfile actor, UUID id, String fullName, UUID roleId,
                     Boolean active, Boolean mustChangePassword, String password) {
        requireAdmin(actor);
        if (id == null || roleId == null || active == null || mustChangePassword == null
            || fullName == null || fullName.isBlank() || fullName.trim().length() > 255) {
            throw new InvalidAdminUser("بيانات المستخدم والدور مطلوبة.");
        }
        String hash = password == null || password.isEmpty() ? null : encode(password);
        users.edit(actor.id(), id, fullName.trim(), roleId, active, mustChangePassword, hash);
    }

    public void resetPassword(UserProfile actor, UUID id, String password) {
        requireAdmin(actor);
        if (id == null) throw new InvalidAdminUser("المستخدم غير صالح.");
        users.resetPassword(actor.id(), id, encode(password));
    }

    private String encode(String password) {
        if (!PasswordPolicy.validNewPassword(password)) {
            throw new InvalidAdminUser("أدخل كلمة مرور غير فارغة لا تتجاوز 72 بايت UTF-8.");
        }
        return hasher.hash(password);
    }

    private static void requireAdmin(UserProfile actor) {
        if (actor == null || actor.id() == null) {
            throw new UnauthenticatedAdminUser();
        }
        if (!"ADMIN".equals(actor.role())) {
            throw new AdminOnlyOperation();
        }
    }

    public record NewUserRequest(
        String username,
        String fullName,
        UUID roleId,
        boolean isActive,
        String newPassword
    ) {}
}
