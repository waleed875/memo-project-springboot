package io.github.waleed875.memo.modules.audit.application;
import java.util.*;
public interface AuditLogReader {
    AuditLogPage search(UUID actor,AuditLogFilter filter);
    List<String> actions(UUID actor);
}
