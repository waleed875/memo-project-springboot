package io.github.waleed875.memo.modules.identity.application;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

final class AdminUserManagementTest {
    private final AdminUserStore store = mock(AdminUserStore.class);
    private final PasswordHasher hasher = mock(PasswordHasher.class);
    private final AdminUserManagement service = new AdminUserManagement(store, hasher);
    private final UserProfile admin = new UserProfile(
        UUID.fromString("aaaaaaaa-1111-4444-8888-222222222222"), "admin", "Admin", "ADMIN");
    private final UserProfile dataEntry = new UserProfile(
        UUID.fromString("bbbbbbbb-1111-4444-8888-222222222222"), "entry", "Data Entry", "DATA_ENTRY");
    private final UUID roleId = UUID.fromString("cccccccc-1111-4444-8888-222222222222");

    @Test void refusesMissingOrNonAdminIdentityBeforeReadingAnything() {
        assertThrows(UnauthenticatedAdminUser.class,
            () -> service.listUsers(null));
        assertThrows(AdminOnlyOperation.class,
            () -> service.listRoles(dataEntry));
        assertThrows(AdminOnlyOperation.class,
            () -> service.create(dataEntry,
                new AdminUserManagement.NewUserRequest(
                    "entry", "User", roleId, true, "very-strong-password-123")));
        verifyNoInteractions(store, hasher);
    }

    @Test void adminListsOnlySafePublicModels() {
        when(store.listUsers()).thenReturn(List.of());
        when(store.listRoles()).thenReturn(List.of());
        assertTrue(service.listUsers(admin).isEmpty());
        assertTrue(service.listRoles(admin).isEmpty());
        verify(store).listUsers();
        verify(store).listRoles();
    }

    @Test void validatesPasswordAndUsernameBeforeAnyHashOrWrite() {
        for (String invalid : List.of("", " ", "ا".repeat(40), "x\0y")) {
            var request = new AdminUserManagement.NewUserRequest(
                "entry.user", "Entry User", roleId, true, invalid);
            assertThrows(InvalidAdminUser.class, () -> service.create(admin, request));
        }
        var invalidName = new AdminUserManagement.NewUserRequest(
            "illegal username", "Name", roleId, true, "long-unique-password-123");
        assertThrows(InvalidAdminUser.class, () -> service.create(admin, invalidName));
        verifyNoInteractions(hasher, store);
    }

    @Test void arabicUsernameAndShortPasswordAreAccepted() {
        when(hasher.hash("123")).thenReturn("$2a$hash");
        when(store.create(admin.id(), "خالد", "خالد أحمد", roleId, true, "$2a$hash")).thenReturn(roleId);
        assertEquals(roleId, service.create(admin, new AdminUserManagement.NewUserRequest(
            " خالد ", "خالد أحمد", roleId, true, "123")));
        service.resetPassword(admin, roleId, "123");
        verify(store).resetPassword(admin.id(), roleId, "$2a$hash");
    }

    @Test void normalizesUsernameAndForcesPasswordRotationInStore() {
        when(hasher.hash("unique-strong-password-123")).thenReturn("$2a$hash");
        when(store.create(eq(admin.id()), eq("data.entry"), eq("Input User"),
            eq(roleId), eq(true), eq("$2a$hash"))).thenReturn(roleId);
        UUID id = service.create(admin, new AdminUserManagement.NewUserRequest(
            "  DATA.ENTRY  ", " Input User ", roleId, true, "unique-strong-password-123"));
        assertEquals(roleId, id);
        verify(store).create(admin.id(), "data.entry", "Input User", roleId, true, "$2a$hash");
    }
}
