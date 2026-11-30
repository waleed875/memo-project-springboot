package io.github.waleed875.memo.modules.identity.api;

import io.github.waleed875.memo.modules.identity.application.AdminOnlyOperation;
import io.github.waleed875.memo.modules.identity.application.AdminUserManagement;
import io.github.waleed875.memo.modules.identity.application.AdminUserStore;
import io.github.waleed875.memo.modules.identity.application.DuplicateAdminUsername;
import io.github.waleed875.memo.modules.identity.application.InvalidAdminUser;
import io.github.waleed875.memo.modules.masterdata.application.UnauthenticatedMasterDataAccess;
import io.github.waleed875.memo.platform.security.SessionUserResolver;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/admin")
public final class AdminUserController {
    private final AdminUserManagement users;
    private final SessionUserResolver sessions;

    public AdminUserController(AdminUserManagement users, SessionUserResolver sessions) {
        this.users = users;
        this.sessions = sessions;
    }

    @GetMapping("/users")
    public ResponseEntity<List<AdminUserStore.UserView>> users(HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(users.listUsers(sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new)));
    }

    @GetMapping("/roles")
    public ResponseEntity<List<AdminUserStore.RoleView>> roles(HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(users.listRoles(sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new)));
    }

    @PostMapping("/users")
    public ResponseEntity<Map<String, Object>> create(@RequestBody SaveUserRequest body, HttpServletRequest request) {
        if (body == null || body.user() == null) throw new InvalidAdminUser("بيانات المستخدم مطلوبة.");
        NewUserInput u = body.user();
        UUID id = users.create(sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new),
            new AdminUserManagement.NewUserRequest(
                u.username(), u.fullName(), u.roleId(), u.isActive(), body.newPassword()));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(Map.of("id", id, "message", "تم حفظ المستخدم بنجاح."));
    }

    @ExceptionHandler(UnauthenticatedMasterDataAccess.class)
    ResponseEntity<Void> unauthenticated() {
        return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
            .cacheControl(CacheControl.noStore()).build();
    }

    @ExceptionHandler(AdminOnlyOperation.class)
    ResponseEntity<Void> forbidden() {
        return ResponseEntity.status(HttpStatus.FORBIDDEN)
            .cacheControl(CacheControl.noStore()).build();
    }

    @ExceptionHandler(InvalidAdminUser.class)
    ResponseEntity<Map<String, String>> invalid(InvalidAdminUser ex) {
        return ResponseEntity.badRequest().cacheControl(CacheControl.noStore())
            .body(Map.of("message", ex.getMessage()));
    }

    @ExceptionHandler(DuplicateAdminUsername.class)
    ResponseEntity<Map<String, String>> conflict() {
        return ResponseEntity.status(HttpStatus.CONFLICT)
            .cacheControl(CacheControl.noStore())
            .body(Map.of("message", "اسم المستخدم موجود بالفعل."));
    }

    public record SaveUserRequest(NewUserInput user, String newPassword) {}
    public record NewUserInput(String username, String fullName, UUID roleId, boolean isActive,
                               boolean mustChangePassword) {}
}
