package io.github.waleed875.memo.modules.notes.infrastructure;

import java.util.UUID;
import org.springframework.jdbc.core.JdbcOperations;
import io.github.waleed875.memo.modules.notes.domain.NoteSaveValidationException;

/** Evaluate the persisted final source/link state inside the existing mutation
 * transaction and shared NoteLinkWriteLock. Never rewrite historic notes. */
final class EntryCounterpartSubmissionGuard {
    private EntryCounterpartSubmissionGuard() {}

    static void requireForSubmission(JdbcOperations jdbc, UUID noteId, boolean saveAsDraft) {
        if (saveAsDraft) return;
        // Original 070 and 002-only installations retain their old contract.
        if (!Boolean.TRUE.equals(jdbc.queryForObject(
            "select to_regprocedure('core.counterpart_mechanism_enabled()') is not null", Boolean.class))) return;
        if (Boolean.TRUE.equals(jdbc.queryForObject("""
            select exists (
                select 1 from core.notes n join core.note_types t on t.id=n.note_type_id
                where n.id=? and not n.is_deleted and t.code='ENTRY'
                  and not reporting.fn_entry_mechanism_compliant(n.id,null::date)
            )
            """,Boolean.class,noteId))) {
            throw new NoteSaveValidationException(
                "يجب تحديد مقابل لمذكرة الإدخال قبل إرسالها للتدقيق: مذكرة إخراج أو مناقلة، نوع مقابل من البيانات الأساسية، أو غنائم ومستوردات. يمكنك حفظها كمسودة.");
        }
    }
}
