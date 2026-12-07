package io.github.waleed875.memo.modules.notes.infrastructure;
import io.github.waleed875.memo.modules.notes.application.DownloadedNoteAttachment;
import io.github.waleed875.memo.modules.notes.application.NoteAttachmentDownloadReader;
import io.github.waleed875.memo.modules.notes.application.NoteAttachmentMetadata;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;
/**
 * Current DB role, note ownership, attachment-to-note association and bounded
 * data size are checked by a single SELECT (not a previous client-side check).
 * No attachment-ID-only retrieval is allowed.
 */
@Repository
public class JdbcNoteAttachmentDownloadReader implements NoteAttachmentDownloadReader {
    private final JdbcTemplate jdbc;
    public JdbcNoteAttachmentDownloadReader(JdbcTemplate jdbc) { this.jdbc = jdbc; }
    @Override @Transactional(readOnly = true)
    public Optional<DownloadedNoteAttachment> find(UUID noteId, UUID attachmentId, UUID actorId) {
        List<DownloadedNoteAttachment> items = jdbc.query("""
            select a.file_name, a.file_data
            from core.note_attachments a
            join core.notes n on n.id = a.note_id and not n.is_deleted
            join auth.users u on u.id = ? and u.is_active and not u.is_deleted
            join auth.roles r on r.id = u.role_id and r.is_active
            where a.note_id = ? and a.id = ?
              and a.file_data is not null
              and octet_length(a.file_data) between 1 and 10485760
              and (r.code in ('ADMIN', 'REVIEWER', 'VIEWER')
                   or (r.code = 'DATA_ENTRY' and n.created_by = u.id))
            """, (rs, row) -> new DownloadedNoteAttachment(
                rs.getString("file_name"), rs.getBytes("file_data")),
            actorId, noteId, attachmentId);
        return items.stream().findFirst();
    }

    @Override @Transactional(readOnly = true)
    public Optional<DownloadedNoteAttachment> findInvoice(UUID noteId, UUID invoiceId, UUID actorId) {
        return jdbc.query("""
            select i.attachment_file_name, i.attachment_data
            from core.note_source_invoices i
            join core.note_sources s on s.id=i.source_id and s.source_type='INVOICE'
            join core.notes n on n.id=s.note_id and not n.is_deleted
            join auth.users u on u.id=? and u.is_active and not u.is_deleted
            join auth.roles r on r.id=u.role_id and r.is_active
            where n.id=? and i.id=?
              and i.attachment_file_name is not null and btrim(i.attachment_file_name)<>''
              and octet_length(i.attachment_data) between 1 and 10485760
              and (r.code in ('ADMIN','REVIEWER','VIEWER')
                   or (r.code='DATA_ENTRY' and n.created_by=u.id))
            """, (rs,row)->new DownloadedNoteAttachment(rs.getString(1),rs.getBytes(2)),
            actorId,noteId,invoiceId).stream().findFirst();
    }

    // One statement distinguishes an authorized empty note from an inaccessible
    // note. Do not return file_data in the metadata result.
    @Override @Transactional(readOnly = true)
    public Optional<List<NoteAttachmentMetadata>> list(UUID noteId, UUID actorId) {
        var rows = jdbc.query("""
            with allowed as (
                select n.id, n.attachment_file_name, n.attachment_content_type,
                       n.attachment_data, n.created_at, n.created_by
                from core.notes n
                join auth.users u on u.id = ? and u.is_active and not u.is_deleted
                join auth.roles r on r.id = u.role_id and r.is_active
                where n.id = ? and not n.is_deleted
                  and (r.code in ('ADMIN', 'REVIEWER', 'VIEWER')
                       or (r.code = 'DATA_ENTRY' and n.created_by = u.id))
            ), files as (
                select a.id::text as attachment_id, a.note_id, a.file_name,
                       a.content_type, octet_length(a.file_data)::bigint as file_size,
                       a.created_at::timestamp as created_at, a.created_by
                from core.note_attachments a join allowed n on n.id = a.note_id
                where a.file_data is not null
                  and octet_length(a.file_data) between 1 and 10485760
                union all
                select 'primary', n.id, n.attachment_file_name,
                       n.attachment_content_type, octet_length(n.attachment_data)::bigint,
                       n.created_at::timestamp, n.created_by
                from allowed n
                where n.attachment_file_name is not null
                  and btrim(n.attachment_file_name) <> ''
                  and octet_length(n.attachment_data) between 1 and 10485760
                  and not exists (
                      select 1 from core.note_attachments a
                      where a.note_id = n.id and a.file_name = n.attachment_file_name
                        and a.file_data = n.attachment_data
                  )
            )
            select f.attachment_id, n.id as note_id, f.file_name,
                   coalesce(nullif(f.content_type, ''), 'application/octet-stream') as content_type,
                   f.file_size, f.created_at, f.created_by
            from allowed n left join files f on f.note_id = n.id
            order by f.created_at, f.attachment_id
            """, (rs, row) -> new NoteAttachmentMetadata(
                rs.getString("attachment_id"), rs.getObject("note_id", UUID.class),
                rs.getString("file_name"), rs.getString("content_type"),
                rs.getLong("file_size"), rs.getObject("created_at", LocalDateTime.class),
                rs.getObject("created_by", UUID.class)), actorId, noteId);
        if (rows.isEmpty()) return Optional.empty();
        return Optional.of(rows.stream().filter(row -> row.id() != null).toList());
    }

    @Override @Transactional(readOnly = true)
    public Optional<DownloadedNoteAttachment> findPrimary(UUID noteId, UUID actorId) {
        return jdbc.query("""
            select n.attachment_file_name, n.attachment_data
            from core.notes n
            join auth.users u on u.id = ? and u.is_active and not u.is_deleted
            join auth.roles r on r.id = u.role_id and r.is_active
            where n.id = ? and not n.is_deleted
              and n.attachment_file_name is not null
              and btrim(n.attachment_file_name) <> ''
              and octet_length(n.attachment_data) between 1 and 10485760
              and (r.code in ('ADMIN', 'REVIEWER', 'VIEWER')
                   or (r.code = 'DATA_ENTRY' and n.created_by = u.id))
            """, (rs, row) -> new DownloadedNoteAttachment(rs.getString(1), rs.getBytes(2)),
            actorId, noteId).stream().findFirst();
    }
}
