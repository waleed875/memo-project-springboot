package io.github.waleed875.memo.modules.notes.infrastructure;

import io.github.waleed875.memo.modules.notes.application.NoteDraftEditConflict;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;

/** Called only under the note row lock, in the caller's write transaction. */
final class HistoricalAttachmentPreserver {
    private HistoricalAttachmentPreserver() {}

    static void preserve(JdbcTemplate jdbc, UUID noteId) {
        // Do not erase even an old file with incomplete metadata.
        Boolean unnamed = jdbc.queryForObject("""
            select octet_length(attachment_data) > 0
               and (attachment_file_name is null or btrim(attachment_file_name) = '')
            from core.notes where id = ?
            """, Boolean.class, noteId);
        if (Boolean.TRUE.equals(unnamed)) {
            throw new NoteDraftEditConflict("يوجد مرفق تاريخي دون اسم صالح. لا يمكن تعديله دون مراجعة البيانات.");
        }
        // Copy within PostgreSQL: retain bytes and provenance, including old
        // content types. No automatic deletion, revalidation or truncation.
        // A same-name file with different bytes is a distinct historical file.
        jdbc.update("""
            insert into core.note_attachments
                (id, note_id, file_name, content_type, file_data, file_size, created_at, created_by)
            select ?, n.id, n.attachment_file_name,
                coalesce(nullif(n.attachment_content_type, ''), 'application/octet-stream'),
                n.attachment_data, octet_length(n.attachment_data), n.created_at, n.created_by
            from core.notes n
            where n.id = ? and octet_length(n.attachment_data) > 0
              and n.attachment_file_name is not null
              and not exists (
                  select 1 from core.note_attachments a
                  where a.note_id = n.id and a.file_name = n.attachment_file_name
                    and a.file_data = n.attachment_data
              )
            """, UUID.randomUUID(), noteId);
    }
}
