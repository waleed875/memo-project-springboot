package io.github.waleed875.memo.platform.security;

import io.github.waleed875.memo.modules.identity.application.AdminUserManagement;
import io.github.waleed875.memo.modules.identity.application.AdminUserStore;
import io.github.waleed875.memo.modules.identity.application.PasswordHasher;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class AdminUserWiring {
    @Bean
    AdminUserManagement adminUserManagement(AdminUserStore users, PasswordHasher hasher) {
        return new AdminUserManagement(users, hasher);
    }
}
