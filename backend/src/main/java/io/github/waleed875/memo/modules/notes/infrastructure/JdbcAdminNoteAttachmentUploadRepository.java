package io.github.waleed875.memo.modules.notes.infrastructure;

import io.github.waleed875.memo.modules.masterdata.application.MasterDataForbiddenException;
import io.github.waleed875.memo.modules.notes.application.AdminNoteAttachmentUploadRepository;
import io.github.waleed875.memo.modules.notes.application.NoteDraftEditConflict;
import io.github.waleed875.memo.modules.notes.domain.NoteAttachment;
import io.github.waleed875.memo.modules.notes.domain.NoteAttachmentPolicy;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataWriteGate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/**
 * Transactional subset of C# POST /api/notes/{id}/attachment:
 * append one row to core.note_attachments, replace the primary legacy
 * attachment columns, and insert NOTE_ATTACHMENT_UPLOADED audit.
 *
 * Unlike C#, this internal migration slice is ADMIN-only, requires a revision
 * token, and is atomic. Existing secondary attachment rows are never deleted.
 * No public HTTP route is opened.
 */
@Repository
public class JdbcAdminNoteAttachmentUploadRepository
    implements AdminNoteAttachmentUploadRepository {

    private record Before(
        String fileName, String contentType, String status,
        UUID reviewerId, UUID approvedBy, LocalDateTime approvedAt,
        LocalDateTime updatedAt
    ) {}

    private final JdbcTemplate jdbc;
    private final MasterDataWriteGate gate;

    public JdbcAdminNoteAttachmentUploadRepository(JdbcTemplate jdbc, MasterDataWriteGate gate) {
        this.jdbc = jdbc;
        this.gate = gate;
    }

    @Override
    @Transactional
    public UploadResult upload(
        UUID noteId, LocalDateTime expectedUpdatedAt, NoteAttachment attachment, UUID actorId
    ) {
        gate.requireWritable();
        requireActiveAdmin(actorId);
        List<Before> prior = jdbc.query("""
            select attachment_file_name, attachment_content_type, status,
                   reviewer_id, approved_by, approved_at, updated_at
            from core.notes
            where id = ? and not is_deleted
            for update
            """, (rs, row) -> new Before(
                rs.getString("attachment_file_name"),
                rs.getString("attachment_content_type"),
                rs.getString("status"),
                rs.getObject("reviewer_id", UUID.class),
                rs.getObject("approved_by", UUID.class),
                rs.getObject("approved_at", LocalDateTime.class),
                rs.getObject("updated_at", LocalDateTime.class)
            ), noteId);
        if (prior.isEmpty() || !expectedUpdatedAt.equals(prior.getFirst().updatedAt())) {
            throw new NoteDraftEditConflict(
                "تعذر حفظ المرفق لأن المذكرة تغيرت. أعد تحميلها ثم حاول مجدداً.");
        }

        // Preserve a historical-only primary before changing its columns.
        HistoricalAttachmentPreserver.preserve(jdbc, noteId);

        String contentType = NoteAttachmentPolicy.validate(attachment);
        byte[] bytes = attachment.bytes();
        UUID attachmentId = UUID.randomUUID();
        jdbc.update("""
            insert into core.note_attachments(
                id, note_id, file_name, content_type, file_data,
                file_size, created_at, created_by)
            values (?, ?, ?, ?, ?, ?, clock_timestamp(), ?)
            """, attachmentId, noteId, attachment.fileName(), contentType, bytes,
                (long) bytes.length, actorId);

        int updated = jdbc.update("""
            update core.notes
            set attachment_file_name = ?, attachment_content_type = ?,
                attachment_data = ?, updated_by = ?
            where id = ? and not is_deleted and updated_at = ?
            """, attachment.fileName(), contentType, bytes,
                actorId, noteId, expectedUpdatedAt);
        if (updated != 1) {
            throw new NoteDraftEditConflict("تغيرت المذكرة أثناء حفظ المرفق.");
        }
        LocalDateTime nextVersion = jdbc.queryForObject(
            "select updated_at from core.notes where id = ?",
            LocalDateTime.class, noteId);
        Before old = prior.getFirst();
        // Never store binary bytes in audit JSON: only metadata and the
        // freshly created attachment ID. No unrelated workflow fields mutate.
        jdbc.update("""
            insert into audit.logs (
                user_id, action_type, schema_name, table_name, record_id,
                description, old_value, new_value
            ) values (
                ?, 'NOTE_ATTACHMENT_UPLOADED', 'core', 'notes', ?,
                'تم رفع مرفق المذكرة وحفظ البيانات الوصفية',
                jsonb_build_object(
                    'fileName', cast(? as text), 'contentType', cast(? as text),
                    'status', ?, 'reviewerId', cast(? as text),
                    'approvedBy', cast(? as text), 'approvedAt', cast(? as timestamp),
                    'updatedAt', cast(? as timestamp)),
                jsonb_build_object(
                    'attachmentId', cast(? as text),
                    'fileName', ?, 'contentType', ?, 'fileSize', ?,
                    'status', ?, 'reviewerId', cast(? as text),
                    'approvedBy', cast(? as text), 'approvedAt', cast(? as timestamp),
                    'updatedAt', cast(? as timestamp))
            )
            """, actorId, noteId,
            old.fileName(), old.contentType(), old.status(), asText(old.reviewerId()),
            asText(old.approvedBy()), old.approvedAt(), old.updatedAt(),
            attachmentId.toString(), attachment.fileName(), contentType, (long) bytes.length,
            old.status(), asText(old.reviewerId()), asText(old.approvedBy()),
            old.approvedAt(), nextVersion);
        return new UploadResult(attachmentId, nextVersion, contentType, bytes.length);
    }

    @Override
    @Transactional
    public List<UploadResult> uploadBatch(UUID noteId, LocalDateTime expectedUpdatedAt,
            List<NoteAttachment> attachments, UUID actorId) {
        gate.requireWritable();
        // Outer transaction covers ALL appends, primary updates and audit events.
        // The note row remains locked through the whole batch; no partial commit.
        io.github.waleed875.memo.modules.notes.application.AdminNoteAttachmentUploadService.validateBatch(attachments);
        var results = new java.util.ArrayList<UploadResult>();
        LocalDateTime revision = expectedUpdatedAt;
        for (NoteAttachment attachment : attachments) {
            UploadResult result = upload(noteId, revision, attachment, actorId);
            results.add(result);
            revision = result.updatedAt();
        }
        return List.copyOf(results);
    }

    private record ReplacementTarget(String name, String type, long size, boolean primary) {}

    @Override
    @Transactional
    public UploadResult replace(UUID noteId, UUID attachmentId, LocalDateTime expectedUpdatedAt,
        NoteAttachment attachment, UUID actorId) {
        gate.requireWritable();
        requireActiveAdmin(actorId);
        return replaceLocked(noteId, attachmentId, expectedUpdatedAt, attachment, actorId);
    }

    @Override
    @Transactional
    public UploadResult replaceOwned(UUID noteId, UUID attachmentId, LocalDateTime expectedUpdatedAt,
        NoteAttachment attachment, UUID actorId) {
        gate.requireWritable();
        OwnerAttachmentWriteGuard.require(jdbc, noteId, actorId);
        return replaceLocked(noteId, attachmentId, expectedUpdatedAt, attachment, actorId);
    }

    private UploadResult replaceLocked(UUID noteId, UUID attachmentId, LocalDateTime expectedUpdatedAt,
        NoteAttachment attachment, UUID actorId) {
        String type = NoteAttachmentPolicy.validate(attachment);
        var revisions = jdbc.query("""
            select updated_at from core.notes where id=? and not is_deleted for update
            """, (rs,i)->rs.getObject(1,LocalDateTime.class), noteId);
        if (revisions.isEmpty() || !expectedUpdatedAt.equals(revisions.getFirst()))
            throw new NoteDraftEditConflict("تغيرت المذكرة. أعد تحميلها قبل استبدال المرفق.");

        // Preserve any legacy-only bytes first. Never replace a different note's file.
        HistoricalAttachmentPreserver.preserve(jdbc,noteId);
        var targets=jdbc.query("""
            select a.file_name,a.content_type,a.file_size,
                   coalesce(a.file_name=n.attachment_file_name and a.file_data=n.attachment_data,false)
                   and not exists (
                       select 1 from core.note_attachments other
                       where other.note_id=a.note_id and other.id<>a.id
                         and other.file_name=n.attachment_file_name and other.file_data=n.attachment_data
                   ) as is_primary
            from core.note_attachments a join core.notes n on n.id=a.note_id
            where a.id=? and a.note_id=? for update of a
            """,(rs,i)->new ReplacementTarget(rs.getString(1),rs.getString(2),rs.getLong(3),rs.getBoolean(4)),
            attachmentId,noteId);
        if(targets.isEmpty()) throw new io.github.waleed875.memo.modules.notes.application.NoteAttachmentNotFound();
        var old=targets.getFirst();
        byte[] bytes=attachment.bytes();
        UUID replacementId=UUID.randomUUID();
        // Insert before deleting old row, retaining provenance via the audit.
        jdbc.update("""
            insert into core.note_attachments(id,note_id,file_name,content_type,file_data,file_size,created_at,created_by)
            values (?,?,?,?,?,?,clock_timestamp(),?)
            """,replacementId,noteId,attachment.fileName(),type,bytes,(long)bytes.length,actorId);
        if(jdbc.update("delete from core.note_attachments where id=? and note_id=?",attachmentId,noteId)!=1)
            throw new NoteDraftEditConflict("تغير المرفق أثناء الاستبدال.");
        int updated;
        if(old.primary()) {
            updated=jdbc.update("""
                update core.notes set attachment_file_name=?,attachment_content_type=?,attachment_data=?,updated_by=?
                where id=? and not is_deleted and updated_at=?
                """,attachment.fileName(),type,bytes,actorId,noteId,expectedUpdatedAt);
        } else {
            updated=jdbc.update("""
                update core.notes set updated_by=? where id=? and not is_deleted and updated_at=?
                """,actorId,noteId,expectedUpdatedAt);
        }
        if(updated!=1) throw new NoteDraftEditConflict("تغيرت المذكرة أثناء استبدال المرفق.");
        LocalDateTime next=jdbc.queryForObject("select updated_at from core.notes where id=?",LocalDateTime.class,noteId);
        jdbc.update("""
            insert into audit.logs(user_id,action_type,schema_name,table_name,record_id,description,old_value,new_value)
            values (?,'NOTE_ATTACHMENT_REPLACED','core','note_attachments',?,
              'تم استبدال مرفق المذكرة',
              jsonb_build_object('noteId',cast(? as text),'attachmentId',cast(? as text),'fileName',cast(? as text),
                'contentType',cast(? as text),'fileSize',cast(? as bigint)),
              jsonb_build_object('noteId',cast(? as text),'attachmentId',cast(? as text),'fileName',cast(? as text),
                'contentType',cast(? as text),'fileSize',cast(? as bigint),'primaryChanged',cast(? as boolean)))
            """,actorId,noteId,noteId,attachmentId,old.name(),old.type(),old.size(),
            noteId,replacementId,attachment.fileName(),type,(long)bytes.length,old.primary());
        return new UploadResult(replacementId,next,type,bytes.length);
    }

    private void requireActiveAdmin(UUID actorId) {
        List<String> roles = jdbc.query("""
            select r.code from auth.users u
            join auth.roles r on r.id = u.role_id
            where u.id = ? and u.is_active and not u.is_deleted and r.is_active
            for share of u, r
            """, (rs, row) -> rs.getString(1), actorId);
        if (roles.size() != 1 || !"ADMIN".equals(roles.getFirst())) {
            throw new MasterDataForbiddenException();
        }
    }

    private static String asText(UUID id) {
        return id == null ? null : id.toString();
    }
}
