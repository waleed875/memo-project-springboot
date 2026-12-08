package io.github.waleed875.memo.modules.audit.application;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

/** Only safe display fields; raw old/new JSON and password material are not exposed. */
public record AuditLogPage(List<Item> items,long totalCount,int pageNumber,int pageSize,long totalPages) {
    public AuditLogPage {items=List.copyOf(items);}
    public record Item(String id,UUID userId,String userName,String actionType,String schemaName,String tableName,
        UUID recordId,String description,LocalDateTime createdAt,UUID noteId,String noteNumber,String companyName) {}
}
