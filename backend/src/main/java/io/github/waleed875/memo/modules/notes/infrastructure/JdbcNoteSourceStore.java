package io.github.waleed875.memo.modules.notes.infrastructure;

import io.github.waleed875.memo.modules.notes.application.NoteAccessDenied;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataForbiddenException;
import io.github.waleed875.memo.modules.notes.application.NoteCreateConflict;
import io.github.waleed875.memo.modules.notes.application.NoteSourceStore;
import io.github.waleed875.memo.modules.notes.domain.NoteAttachment;
import io.github.waleed875.memo.modules.notes.domain.NoteAttachmentPolicy;
import io.github.waleed875.memo.modules.notes.domain.NoteSourceDraft;
import io.github.waleed875.memo.modules.notes.domain.NoteSourceType;
import io.github.waleed875.memo.modules.notes.domain.NoteSourceView;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataWriteGate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Restricted source write/read adapter against migration 063.
 * Access is rechecked under an exclusive note-row lock before a mutation.
 * Sources, exit refs/invoices/loot, note loot flag and JSONB audit are one
 * transaction. The DB's original source/ref triggers remain authoritative.
 */
@Repository
public class JdbcNoteSourceStore implements NoteSourceStore {
    private final JdbcTemplate jdbc;
    private final MasterDataWriteGate gate;
    private final NamedParameterJdbcTemplate named;

    public JdbcNoteSourceStore(JdbcTemplate jdbc, NamedParameterJdbcTemplate named, MasterDataWriteGate gate) {
        this.jdbc = jdbc;
        this.gate = gate;
        this.named = named;
    }

    private record NoteScope(UUID companyId, String type, UUID owner, String status) {}

    private NoteScope note(UUID id, UUID requester, boolean ownOnly, boolean lock) {
        String query = """
            select n.company_id, nt.code, n.created_by, n.status
            from core.notes n join core.note_types nt on nt.id = n.note_type_id
            where n.id = ? and not n.is_deleted
            """ + (lock ? " for update of n" : "");
        List<NoteScope> rows = jdbc.query(query,
            (rs, row) -> new NoteScope(
                rs.getObject(1, UUID.class), rs.getString(2),
                rs.getObject(3, UUID.class), rs.getString(4)), id);
        if (rows.isEmpty()) throw new NoteCreateConflict("المذكرة غير موجودة أو محذوفة.");
        NoteScope scope = rows.get(0);
        if (ownOnly && !requester.equals(scope.owner())) throw new NoteAccessDenied();
        if (lock && ownOnly && !"DRAFT".equals(scope.status()) && !"RETURNED_FOR_CORRECTION".equals(scope.status()))
            throw new NoteCreateConflict("لا يمكن تعديل مصدر المذكرة بعد إرسالها للتدقيق إلا بعد إعادتها للتصحيح.");
        return scope;
    }

    private void requireWriteRole(UUID actor, boolean ownOnly) {
        var roles = jdbc.query("""
            select r.code from auth.users u join auth.roles r on r.id=u.role_id
            where u.id=? and u.is_active and not u.is_deleted and r.is_active
            for share of u,r
            """, (rs,row)->rs.getString(1), actor);
        String expected = ownOnly ? "DATA_ENTRY" : "ADMIN";
        if (roles.size()!=1 || !expected.equals(roles.getFirst()))
            throw new MasterDataForbiddenException();
    }

    private UUID sourceId(UUID noteId) {
        List<UUID> ids = jdbc.query(
            "select id from core.note_sources where note_id = ?",
            (rs, row) -> rs.getObject(1, UUID.class), noteId);
        return ids.isEmpty() ? null : ids.get(0);
    }

    private void requireSourceVersion(UUID sourceId, String expected) {
        // Legacy callers do not submit a precondition; the React Spring client does.
        if (expected == null) return;
        if (sourceId == null && "absent".equals(expected)) return;
        if (sourceId != null && expected.length() > 37 && expected.length() <= 100
            && expected.charAt(36) == ':') {
            try {
                UUID expectedId = UUID.fromString(expected.substring(0, 36));
                LocalDateTime revision = LocalDateTime.parse(expected.substring(37));
                LocalDateTime actual = jdbc.queryForObject(
                    "select updated_at from core.note_sources where id=? for update",
                    LocalDateTime.class, sourceId);
                if (sourceId.equals(expectedId) && revision.equals(actual)) return;
            } catch (IllegalArgumentException | java.time.format.DateTimeParseException invalid) {
                // Treat malformed or stale tokens identically.
            }
        }
        throw new NoteCreateConflict("تغير مصدر المذكرة. أعد تحميل المصدر قبل الحفظ أو الإزالة.");
    }

    /** Safe structured audit snapshot; never embeds invoice attachment bytes. */
    private String snapshot(UUID sourceId) {
        if (sourceId == null) return null;
        List<String> values = jdbc.query("""
            select jsonb_build_object(
                'id', s.id, 'noteId', s.note_id, 'sourceType', s.source_type,
                'otherDescription', s.other_description,
                'lootDescription', (
                    select l.description from core.note_source_loot l
                    where l.source_id = s.id),
                'exitReferences', (
                    select coalesce(jsonb_agg(
                        jsonb_build_object('exitNoteId', r.exit_note_id,
                                           'referenceOrder', r.reference_order)
                        order by r.reference_order, r.exit_note_id), '[]'::jsonb)
                    from core.note_source_exit_refs r where r.source_id = s.id),
                'invoices', (
                    select coalesce(jsonb_agg(
                        jsonb_build_object('id', i.id,
                            'invoiceNumber', i.invoice_number, 'invoiceDate', i.invoice_date,
                            'destination', i.destination, 'attachmentFileName', i.attachment_file_name,
                            'attachmentContentType', i.attachment_content_type,
                            'attachmentBytes', coalesce(octet_length(i.attachment_data), 0))
                        order by i.invoice_date nulls last, i.invoice_number, i.id
                    ), '[]'::jsonb)
                    from core.note_source_invoices i where i.source_id = s.id))
                || case when to_jsonb(s)->>'counterpart_type_id' is not null
                    then jsonb_build_object('counterpartTypeId',to_jsonb(s)->>'counterpart_type_id')
                    else '{}'::jsonb end
            from core.note_sources s where s.id = ?
            """, (rs, row) -> rs.getString(1), sourceId);
        return values.isEmpty() ? null : values.get(0);
    }

    private void audit(UUID noteId, UUID actor, String action,
                       String before, String after) {
        jdbc.update("""
            insert into audit.logs(
                user_id, action_type, schema_name, table_name, record_id,
                description, old_value, new_value)
            values (?, ?, 'core', 'note_sources', ?,
                'تعديل مصدر مذكرة الإدخال مع أثر تدقيق كامل',
                cast(? as jsonb), cast(? as jsonb))
            """, actor, action, noteId, before, after);
    }

    @Override
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Optional<NoteSourceView> read(UUID noteId, UUID actor, boolean ownOnly) {
        NoteScope scope = note(noteId, actor, ownOnly, false);
        if (!"ENTRY".equals(scope.type())) return Optional.empty();
        var rows = jdbc.query("""
            select id, note_id, source_type, other_description, updated_at,
                (to_jsonb(s)->>'counterpart_type_id')::uuid as counterpart_type_id
            from core.note_sources s where note_id = ?
            """, (rs, row) -> new Object[]{
                rs.getObject("id", UUID.class),
                rs.getObject("note_id", UUID.class),
                rs.getString("source_type"), rs.getString("other_description"),
                rs.getObject("updated_at", LocalDateTime.class), rs.getObject("counterpart_type_id", UUID.class)
            }, noteId);
        if (rows.isEmpty()) return Optional.empty();
        Object[] raw = rows.get(0);
        UUID source = (UUID) raw[0];
        List<NoteSourceView.ExitReferenceView> refs = jdbc.query("""
            select r.exit_note_id, r.reference_order, n.note_number
            from core.note_source_exit_refs r
            left join core.notes n on n.id = r.exit_note_id
            where r.source_id = ? order by r.reference_order, r.id
            """, (rs, row) -> new NoteSourceView.ExitReferenceView(
                rs.getObject(1, UUID.class), rs.getInt(2), rs.getString(3)), source);
        List<NoteSourceView.InvoiceView> invoices = jdbc.query("""
            select id, invoice_number, invoice_date, destination, attachment_file_name
            from core.note_source_invoices where source_id = ?
            order by invoice_date nulls last, invoice_number, id
            """, (rs, row) -> new NoteSourceView.InvoiceView(
                rs.getObject(1, UUID.class), rs.getString(2),
                rs.getDate(3) == null ? null : rs.getDate(3).toLocalDate(),
                rs.getString(4), rs.getString(5),
                rs.getString(5) != null && !rs.getString(5).isBlank()), source);
        List<String> loot = jdbc.query(
            "select description from core.note_source_loot where source_id = ?",
            (rs, row) -> rs.getString(1), source);
        return Optional.of(new NoteSourceView(
            source, (UUID) raw[1], NoteSourceType.valueOf(
                ((String) raw[2]).substring(0, 1)
                + ((String) raw[2]).substring(1).toLowerCase(java.util.Locale.ROOT)),
            (String) raw[3], loot.isEmpty() ? null : loot.get(0),
            (LocalDateTime) raw[4], refs, invoices, (UUID) raw[5]));
    }

    @Override
    @Transactional
    public void save(UUID noteId, UUID actor, boolean ownOnly, NoteSourceDraft draft) {
        gate.requireWritable();
        // Must precede note FOR UPDATE and source-trigger link writes.
        requireWriteRole(actor, ownOnly);
        NoteLinkWriteLock.acquire(jdbc);
        NoteScope scope = note(noteId, actor, ownOnly, true);
        if (!"ENTRY".equals(scope.type())) {
            throw new NoteCreateConflict("يمكن تعيين مصادر لمذكرات الإدخال فقط.");
        }
        if (draft.sourceType() == NoteSourceType.Exit) {
            List<UUID> ids = draft.exitReferences().stream()
                .map(NoteSourceDraft.ExitReference::exitNoteId).toList();
            var args = new MapSqlParameterSource()
                .addValue("ids", ids).addValue("company", scope.companyId());
            Integer count = named.queryForObject("""
                select count(*) from core.notes n
                join core.note_types nt on nt.id = n.note_type_id
                where n.id in (:ids) and not n.is_deleted
                  and n.company_id = :company and nt.code = 'EXIT'
                """, args, Integer.class);
            if (count == null || count != ids.size()) {
                throw new NoteCreateConflict(
                    "مذكرات الإخراج المرجعية يجب أن تكون فعالة ومن الشركة نفسها.");
            }
        }

        UUID oldId = sourceId(noteId);
        requireSourceVersion(oldId, draft.expectedSourceVersion());
        if (TransferLinkCapability.enabled(jdbc) && draft.sourceType() == NoteSourceType.Loot
            && Boolean.TRUE.equals(jdbc.queryForObject("""
                select exists (
                    select 1 from core.note_links l
                    join core.notes n on n.id=case when l.source_note_id=? then l.related_note_id else l.source_note_id end
                    join core.note_types t on t.id=n.note_type_id
                    where (l.source_note_id=? or l.related_note_id=?) and t.code='TRANSFER')
                """, Boolean.class, noteId, noteId, noteId))) {
            throw new NoteCreateConflict("ألغ ربط مذكرات المناقلة قبل تصنيف المذكرة غنائم.");
        }
        String alternativeName = null;
        var alternative = draft.alternativeCounterpart();
        if (alternative != null) {
            io.github.waleed875.memo.modules.notes.domain.NoteSourcePolicy.validate(draft);
            if (!Boolean.TRUE.equals(jdbc.queryForObject(
                "select to_regclass('core.counterpart_types') is not null and exists (select 1 from information_schema.columns where table_schema='core' and table_name='note_sources' and column_name='counterpart_type_id')", Boolean.class)))
                throw new NoteCreateConflict("ترحيل أنواع المقابل غير متاح.");
            if (Boolean.TRUE.equals(jdbc.queryForObject("""
                select exists(select 1 from core.note_links where source_note_id=? or related_note_id=?)
                    or exists(select 1 from core.note_sources where note_id=? and source_type<>'OTHER')
                    or exists(select 1 from core.notes where id=? and is_loot)
                """,Boolean.class,noteId,noteId,noteId,noteId)))
                throw new NoteCreateConflict("أزل الروابط أو المصدر الحالي صراحةً قبل اختيار نوع مقابل بديل.");
            var labels = jdbc.query("""
                select name_ar from core.counterpart_types where id=? and revision=? and is_active for share
                """,(rs,n)->rs.getString(1),alternative.id(),alternative.revision());
            if (labels.isEmpty()) throw new NoteCreateConflict("تغير نوع المقابل أو أصبح معطلاً. أعد اختياره.");
            alternativeName=labels.getFirst();
        }
        String before = snapshot(oldId);
        // Existing invoice IDs are scoped to this exact source. Reject stale,
        // foreign or duplicate identities before changing any source rows.
        if (draft.sourceType() == NoteSourceType.Invoice) {
            var existingIds = oldId == null ? java.util.Set.<UUID>of() : new java.util.HashSet<>(
                jdbc.query("select id from core.note_source_invoices where source_id=? for update",
                    (rs, row) -> rs.getObject(1, UUID.class), oldId));
            var submittedIds = new java.util.HashSet<UUID>();
            for (var invoice : draft.invoices()) {
                if (invoice.id() != null &&
                    (!existingIds.contains(invoice.id()) || !submittedIds.add(invoice.id()))) {
                    throw new NoteCreateConflict("الفاتورة غير تابعة لهذا المصدر أو تغيرت. أعد تحميل المصدر.");
                }
            }
        }
        UUID source = jdbc.queryForObject("""
            insert into core.note_sources(
                note_id, source_type, other_description, created_by)
            values (?, ?, ?, ?)
            on conflict (note_id) do update set
                source_type = excluded.source_type,
                other_description = excluded.other_description,
                updated_at = greatest(clock_timestamp()::timestamp, core.note_sources.updated_at + interval '1 microsecond')
            returning id
            """, UUID.class, noteId, draft.sourceType().name().toUpperCase(
                java.util.Locale.ROOT),
            draft.sourceType() == NoteSourceType.Other
                ? (alternativeName != null ? alternativeName : draft.otherDescription().trim()) : null,
            actor);
        if (alternative != null) {
            jdbc.update("update core.note_sources set counterpart_type_id=? where id=?",alternative.id(),source);
        }

        jdbc.update("delete from core.note_source_exit_refs where source_id = ?", source);
        if (draft.sourceType() != NoteSourceType.Invoice) {
            jdbc.update("delete from core.note_source_invoices where source_id = ?", source);
        } else {
            var retainedIds = draft.invoices().stream().map(NoteSourceDraft.Invoice::id)
                .filter(java.util.Objects::nonNull).toList();
            if (retainedIds.isEmpty()) {
                jdbc.update("delete from core.note_source_invoices where source_id = ?", source);
            } else {
                named.update("delete from core.note_source_invoices where source_id=:source and id not in (:ids)",
                    new MapSqlParameterSource().addValue("source", source).addValue("ids", retainedIds));
            }
        }
        jdbc.update("delete from core.note_source_loot where source_id = ?", source);

        if (draft.sourceType() == NoteSourceType.Exit) {
            for (int i = 0; i < draft.exitReferences().size(); i++) {
                jdbc.update("""
                    insert into core.note_source_exit_refs(
                        source_id, exit_note_id, reference_order)
                    values (?, ?, ?)
                    """, source, draft.exitReferences().get(i).exitNoteId(), i + 1);
            }
        } else if (draft.sourceType() == NoteSourceType.Invoice) {
            for (var invoice : draft.invoices()) {
                NoteAttachment attachment = invoice.attachment();
                String type = NoteAttachmentPolicy.validate(attachment);
                String destination = invoice.destination() == null ? null : invoice.destination().trim();
                if (invoice.id() == null) {
                    jdbc.update("""
                        insert into core.note_source_invoices(
                            source_id, invoice_number, invoice_date, destination,
                            attachment_file_name, attachment_content_type, attachment_data)
                        values (?, ?, ?, ?, ?, ?, ?)
                        """, source, invoice.invoiceNumber().trim(), invoice.invoiceDate(), destination,
                        attachment == null ? null : attachment.fileName(),
                        type, attachment == null ? null : attachment.bytes());
                } else {
                    int changed;
                    if (attachment == null) {
                        changed = jdbc.update("""
                            update core.note_source_invoices
                            set invoice_number=?, invoice_date=?, destination=?
                            where id=? and source_id=?
                            """, invoice.invoiceNumber().trim(), invoice.invoiceDate(), destination,
                            invoice.id(), source);
                    } else {
                        changed = jdbc.update("""
                            update core.note_source_invoices
                            set invoice_number=?, invoice_date=?, destination=?,
                                attachment_file_name=?, attachment_content_type=?, attachment_data=?
                            where id=? and source_id=?
                            """, invoice.invoiceNumber().trim(), invoice.invoiceDate(), destination,
                            attachment.fileName(), type, attachment.bytes(), invoice.id(), source);
                    }
                    if (changed != 1) throw new NoteCreateConflict("تغيرت الفاتورة أثناء الحفظ.");
                }
            }
        } else if (draft.sourceType() == NoteSourceType.Loot) {
            jdbc.update("""
                insert into core.note_source_loot(source_id, description)
                values (?, ?)
                """, source, draft.lootDescription().trim());
        }

        jdbc.update("update core.notes set is_loot = ? where id = ?",
            draft.sourceType() == NoteSourceType.Loot, noteId);
        audit(noteId, actor, "UPDATE_NOTE_SOURCE", before, snapshot(source));
    }

    @Override
    @Transactional
    public void remove(UUID noteId, UUID actor, boolean ownOnly) {
        gate.requireWritable();
        remove(noteId, actor, ownOnly, null);
    }

    @Override
    @Transactional
    public void remove(UUID noteId, UUID actor, boolean ownOnly, String expectedSourceVersion) {
        gate.requireWritable();
        requireWriteRole(actor, ownOnly);
        NoteLinkWriteLock.acquire(jdbc);
        NoteScope scope = note(noteId, actor, ownOnly, true);
        if (!"ENTRY".equals(scope.type())) {
            throw new NoteCreateConflict("يمكن إزالة مصادر مذكرات الإدخال فقط.");
        }
        UUID source = sourceId(noteId);
        requireSourceVersion(source, expectedSourceVersion);
        if (source == null) throw new NoteCreateConflict("مصدر المذكرة غير موجود.");
        String before = snapshot(source);
        // Delete EXIT refs while their parent is still visible to the legacy
        // reverse trigger. A cascading parent delete alone cannot resolve it.
        if (TransferLinkCapability.enabled(jdbc))
            jdbc.update("delete from core.note_source_exit_refs where source_id = ?", source);
        jdbc.update("delete from core.note_sources where id = ?", source);
        jdbc.update("update core.notes set is_loot = false where id = ?", noteId);
        audit(noteId, actor, "REMOVE_NOTE_SOURCE", before, null);
    }
}
