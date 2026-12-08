package io.github.waleed875.memo.modules.notes.infrastructure;

import io.github.waleed875.memo.modules.notes.application.CompleteIndicatorCommand;
import io.github.waleed875.memo.modules.notes.application.CompleteIndicatorRepository;
import io.github.waleed875.memo.modules.notes.application.NoteAccessDenied;
import io.github.waleed875.memo.modules.notes.application.NoteDraftEditConflict;
import io.github.waleed875.memo.modules.notes.domain.IndicatorValue;
import java.time.LocalDateTime;
import java.util.UUID;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataWriteGate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/** Original CompleteUnreviewedFieldAsync: single absent/zero value, unchanged workflow. */
@Repository
public class JdbcCompleteIndicatorRepository implements CompleteIndicatorRepository {
    private record Note(UUID type, LocalDateTime revision) {}
    private final JdbcTemplate jdbc;
    private final MasterDataWriteGate gate;
    public JdbcCompleteIndicatorRepository(JdbcTemplate jdbc, MasterDataWriteGate gate) { this.jdbc = jdbc; this.gate = gate; }

    @Override
    @Transactional
    public void complete(CompleteIndicatorCommand command, UUID actorId) {
        gate.requireWritable();
        var roles = jdbc.query("""
            select r.code from auth.users u join auth.roles r on r.id=u.role_id
            where u.id=? and u.is_active and not u.is_deleted and r.is_active
            for share of u,r
            """, (rs,row)->rs.getString(1), actorId);
        if (roles.size()!=1 || !java.util.Set.of("ADMIN","REVIEWER").contains(roles.getFirst()))
            throw new NoteAccessDenied();

        var notes = jdbc.query("""
            select note_type_id,updated_at from core.notes
            where id=? and not is_deleted for update
            """,(rs,row)->new Note(rs.getObject(1,UUID.class),rs.getObject(2,LocalDateTime.class)),command.noteId());
        if (notes.isEmpty() || !command.expectedUpdatedAt().equals(notes.getFirst().revision()))
            throw new NoteDraftEditConflict("تغيرت المذكرة أو لم تعد متاحة. أعد تحميل القائمة.");

        // Same lock protocol as the current definition and indicator writers.
        jdbc.queryForObject("select pg_advisory_xact_lock(hashtextextended(?, 712))",
            (rs,row)->rs.getObject(1),"note-type-fields:"+notes.getFirst().type().toString().replace("-",""));
        var fields=jdbc.query("""
            select nf.name_ar from core.note_type_fields ntf join core.note_fields nf on nf.id=ntf.field_id
            where ntf.note_type_id=? and ntf.field_id=? and ntf.is_active and not ntf.is_deleted
                and nf.is_active and not nf.is_deleted
            for share of ntf,nf
            """,(rs,row)->rs.getString(1),notes.getFirst().type(),command.fieldId());
        if(fields.size()!=1) throw new NoteDraftEditConflict("البند غير نشط أو لم يعد مرتبطاً بنوع المذكرة.");
        String name=fields.getFirst();

        // Conditional upsert is also safe against a concurrent insert of a missing row.
        int changed=jdbc.update("""
            insert into core.note_field_values(id,note_id,field_id,field_value,inactive_reason,created_by,updated_by)
            values (?,?,?,?,?,?,?)
            on conflict (note_id,field_id) do update set field_value=excluded.field_value,
                inactive_reason=excluded.inactive_reason,updated_by=excluded.updated_by,updated_at=now()
            where core.note_field_values.field_value=0
            """,UUID.randomUUID(),command.noteId(),command.fieldId(),command.value().shortValue(),command.reason(),actorId,actorId);
        if(changed!=1) throw new NoteDraftEditConflict("تم تقييم البند سابقاً. أعد تحميل القائمة.");

        int noteChanged=jdbc.update("""
            update core.notes set updated_at=now(),updated_by=?
            where id=? and not is_deleted and updated_at=?
            """,actorId,command.noteId(),command.expectedUpdatedAt());
        if(noteChanged!=1) throw new NoteDraftEditConflict("تغيرت المذكرة أثناء الحفظ.");
        jdbc.update("""
            insert into audit.logs(user_id,action_type,schema_name,table_name,record_id,description,old_value,new_value)
            values (?,'COMPLETE_UNREVIEWED_FIELD','core','note_field_values',?,?,
                jsonb_build_object('noteId',cast(? as text),'fieldId',cast(? as text),'fieldName',cast(? as text),'value',0,'reviewerId',cast(? as text)),
                jsonb_build_object('noteId',cast(? as text),'fieldId',cast(? as text),'fieldName',cast(? as text),'value',cast(? as integer),'reason',cast(? as text),'reviewerId',cast(? as text)))
            """,actorId,command.noteId(),"استكمال البند «"+name+"» من قائمة البنود غير المراجعة.",
            command.noteId(),command.fieldId(),name,actorId,
            command.noteId(),command.fieldId(),name,command.value(),command.reason(),actorId);
        jdbc.update("""
            insert into core.note_review_history(id,note_id,action,reason,user_id)
            values (?,?,'COMPLETE_UNREVIEWED_FIELD',?,?)
            """,UUID.randomUUID(),command.noteId(),"البند: "+name+"; السابق: Unreviewed; الجديد: "+IndicatorValue.values()[command.value()],actorId);
    }
}
