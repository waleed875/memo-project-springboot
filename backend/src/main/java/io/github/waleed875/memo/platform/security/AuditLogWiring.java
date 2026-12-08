package io.github.waleed875.memo.platform.security;
import io.github.waleed875.memo.modules.audit.application.*;
import org.springframework.context.annotation.*;
@Configuration
public class AuditLogWiring {
    @Bean AuditLogService auditLogService(AuditLogReader reader){return new AuditLogService(reader);}
}
