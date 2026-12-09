package io.github.waleed875.memo.modules.notes.infrastructure;

import io.github.waleed875.memo.modules.notes.domain.NoteSaveValidationException;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;

/** Called under the shared link/source mutation lock before inserting a new pair. */
final class TransferLinkSourceGuard {
    private TransferLinkSourceGuard() {}
    static void requireCompatible(JdbcTemplate jdbc, UUID first, UUID second) {
        if (!TransferLinkCapability.enabled(jdbc)) return;
        var blocked = jdbc.query("""
            select case when n.is_loot or s.source_type='LOOT' then 'LOOT'
                        when to_jsonb(s)->>'counterpart_type_id' is not null then 'ALTERNATIVE'
                        when other_type.code='EXIT' and s.source_type in ('INVOICE','OTHER') then s.source_type
                        else null end as reason
            from core.notes n
            join core.note_types t on t.id=n.note_type_id and t.code='ENTRY'
            join core.notes other on other.id=case when n.id=? then ? else ? end
            join core.note_types other_type on other_type.id=other.note_type_id
            left join core.note_sources s on s.note_id=n.id
            where n.id in (?,?)
            """, (rs,row)->rs.getString("reason"),first,second,first,first,second);
        if (blocked.contains("ALTERNATIVE"))
            throw new NoteSaveValidationException("أزل نوع المقابل البديل صراحةً قبل ربط المذكرة بمذكرة أخرى.");
        if (blocked.contains("LOOT"))
            throw new NoteSaveValidationException("أزل تصنيف الغنائم قبل ربط المذكرة.");
        if (blocked.contains("INVOICE") || blocked.contains("OTHER"))
            throw new NoteSaveValidationException("غيّر مصدر المذكرة صراحةً قبل إضافة رابط إخراج، حفاظاً على بيانات المصدر ومرفقاته.");
    }
}
