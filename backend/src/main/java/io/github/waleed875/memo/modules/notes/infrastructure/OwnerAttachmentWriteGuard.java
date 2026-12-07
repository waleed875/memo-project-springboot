package io.github.waleed875.memo.modules.notes.infrastructure;

import io.github.waleed875.memo.modules.masterdata.application.MasterDataForbiddenException;
import io.github.waleed875.memo.modules.notes.application.NoteAccessDenied;
import io.github.waleed875.memo.modules.notes.application.NoteDraftEditConflict;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;

/** Called inside the attachment write transaction; row locks survive until commit. */
final class OwnerAttachmentWriteGuard {
    private OwnerAttachmentWriteGuard() {}
    private record Owner(UUID createdBy, String status) {}

    static void require(JdbcTemplate jdbc, UUID noteId, UUID actor) {
        var roles = jdbc.query("""
            select r.code from auth.users u join auth.roles r on r.id=u.role_id
            where u.id=? and u.is_active and not u.is_deleted and r.is_active
            for share of u,r
            """, (rs,i)->rs.getString(1), actor);
        if (roles.size()!=1 || !"DATA_ENTRY".equals(roles.getFirst()))
            throw new MasterDataForbiddenException();
        var rows = jdbc.query("""
            select created_by,status from core.notes where id=? and not is_deleted for update
            """, (rs,i)->new Owner(rs.getObject(1,UUID.class),rs.getString(2)), noteId);
        if (rows.isEmpty() || !actor.equals(rows.getFirst().createdBy()))
            throw new NoteAccessDenied();
        String status = rows.getFirst().status();
        if (!"DRAFT".equals(status) && !"RETURNED_FOR_CORRECTION".equals(status))
            throw new NoteDraftEditConflict("لا يمكن تعديل المرفقات بعد إرسال المذكرة للتدقيق إلا بعد إعادتها للتصحيح.");
    }
}
