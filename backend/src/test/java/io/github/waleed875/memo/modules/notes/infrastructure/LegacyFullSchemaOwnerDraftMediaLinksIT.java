package io.github.waleed875.memo.modules.notes.infrastructure;

import static org.junit.jupiter.api.Assertions.*;

import io.github.waleed875.memo.modules.identity.application.UserProfile;
import io.github.waleed875.memo.modules.notes.application.NoteDraftEditCommand;
import io.github.waleed875.memo.modules.notes.application.NoteDraftMetadata;
import io.github.waleed875.memo.modules.notes.domain.NoteSaveValidationException;
import io.github.waleed875.memo.modules.notes.application.NoteDraftEditConflict;
import io.github.waleed875.memo.modules.notes.application.NoteDraftEditRepository;
import io.github.waleed875.memo.modules.notes.application.NoteDraftEditService;
import io.github.waleed875.memo.modules.notes.domain.IndicatorValue;
import io.github.waleed875.memo.modules.notes.domain.NoteAttachment;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionProxyFactoryBean;

@EnabledIfEnvironmentVariable(named = "MEMO_FULL_LEGACY_SCHEMA", matches = "true")
class LegacyFullSchemaOwnerDraftMediaLinksIT {
    private JdbcTemplate jdbc;
    private NoteDraftEditService service;
    private UserProfile actor;
    private UUID user, company, entryType, exitType;
    private static final byte[] PDF = "%PDF-1.7\n1 0 obj\nendobj\n%%EOF\n"
        .getBytes(StandardCharsets.US_ASCII);

    @BeforeEach void setup() {
        var ds = new DriverManagerDataSource(
            "jdbc:postgresql://" + System.getenv("PGHOST") + ":"
                + System.getenv("PGPORT") + "/" + System.getenv("PGDATABASE"),
            System.getenv("PGUSER"), System.getenv("PGPASSWORD"));
        jdbc = new JdbcTemplate(ds);
        jdbc.update("insert into system.app_settings(key,value) values ('APP_MODE','SERVER') on conflict(key) do update set value=excluded.value");
        var proxy = new TransactionProxyFactoryBean();
        proxy.setTarget(new JdbcNoteDraftEditRepository(
            jdbc, new NamedParameterJdbcTemplate(ds), new io.github.waleed875.memo.modules.masterdata.infrastructure.JdbcMasterDataWriteGate(jdbc, true, "SERVER")));
        proxy.setTransactionManager(new JdbcTransactionManager(ds));
        proxy.setTransactionAttributeSource(new AnnotationTransactionAttributeSource());
        proxy.setProxyInterfaces(new Class<?>[]{NoteDraftEditRepository.class});
        proxy.afterPropertiesSet();
        service = new NoteDraftEditService(
            (NoteDraftEditRepository)proxy.getObject(), () -> {},
            Clock.fixed(Instant.parse("2026-11-25T09:00:00Z"), ZoneOffset.UTC));
        UUID role = jdbc.queryForObject(
            "select id from auth.roles where code = 'DATA_ENTRY'", UUID.class);
        user = UUID.randomUUID();
        jdbc.update("""
            insert into auth.users(id, username, password_hash, full_name, role_id)
            values (?, ?, 'integration-only', 'Draft owner', ?)
            """, user, "owner_" + user.toString().substring(0, 12), role);
        actor = new UserProfile(user, "owner", "Draft owner", "DATA_ENTRY");
        company = UUID.randomUUID();
        jdbc.update("insert into core.companies(id,name) values (?,'Draft media test')", company);
        entryType = jdbc.queryForObject(
            "select id from core.note_types where code = 'ENTRY'", UUID.class);
        exitType = jdbc.queryForObject(
            "select id from core.note_types where code = 'EXIT'", UUID.class);
    }

    private UUID note(UUID type, String state) {
        UUID id = UUID.randomUUID();
        String number = Long.toString(500000000L
            + Math.floorMod(id.getMostSignificantBits(), 100000000L));
        jdbc.update("""
            insert into core.notes(id, note_number, note_number_normalized,
               note_number_value, note_year, note_type_id, company_id,
               writing_date, arrival_at, created_by, status, notes)
            values (?, ?, ?, ?, 2026, ?, ?, date '2026-11-20',
                    date '2026-11-24', ?, ?, 'before')
            """, id, number, number, Long.parseLong(number),
            type, company, user, state);
        return id;
    }

    private List<NoteDraftEditCommand.IndicatorInput> requiredCorrect() {
        return jdbc.query("""
            select ntf.field_id from core.note_type_fields ntf
            join core.note_fields nf on nf.id = ntf.field_id
            where ntf.note_type_id = ? and ntf.is_active and nf.is_active
              and not ntf.is_deleted and not nf.is_deleted
            order by ntf.sort_order, ntf.field_id
            """, (rs, i) -> new NoteDraftEditCommand.IndicatorInput(
                rs.getObject(1, UUID.class), IndicatorValue.Correct, null), entryType);
    }

    private LocalDateTime version(UUID id) {
        return jdbc.queryForObject(
            "select updated_at from core.notes where id = ?", LocalDateTime.class, id);
    }
    private int count(String table, String field, UUID id) {
        return jdbc.queryForObject("select count(*) from " + table
            + " where " + field + " = ?", Integer.class, id);
    }
    private int links(UUID id) {
        return jdbc.queryForObject(
            "select count(*) from core.note_links where source_note_id=? or related_note_id=?",
            Integer.class, id, id);
    }
    private int sourceRefs(UUID id) {
        return jdbc.queryForObject("""
            select count(*) from core.note_source_exit_refs r
              join core.note_sources s on s.id=r.source_id where s.note_id=?
            """, Integer.class, id);
    }
    private NoteDraftEditCommand command(UUID id, List<UUID> before, List<UUID> after,
                                         NoteAttachment attachment) {
        return new NoteDraftEditCommand(id, version(id), "after", false, false,
            requiredCorrect(), attachment, before, after);
    }

    @Test void correctionWithTransferAndExitKeepsExitSourceSeparate() throws Exception {
        var path = java.nio.file.Path.of("database/spring-migrations/002_entry_transfer_link_guard.sql");
        if (!java.nio.file.Files.exists(path)) path = java.nio.file.Path.of("..").resolve(path);
        String migration = java.nio.file.Files.readString(path);
        UUID transferType = jdbc.queryForObject("select id from core.note_types where code='TRANSFER'",UUID.class);
        UUID id=note(entryType,"RETURNED_FOR_CORRECTION"), x=note(exitType,"COMPLETE"), t=note(transferType,"COMPLETE");
        jdbc.update("update core.notes set return_reason='fix transfer link' where id=?",id);
        var cmd=command(id,List.of(),List.of(x,t),null);
        assertThrows(io.github.waleed875.memo.modules.notes.domain.NoteSaveValidationException.class,()->service.edit(actor,cmd));
        assertEquals(0,links(id));
        var tx=new org.springframework.transaction.support.TransactionTemplate(
            new JdbcTransactionManager(java.util.Objects.requireNonNull(jdbc.getDataSource())));
        tx.executeWithoutResult(status -> {
            try {
                jdbc.execute(migration);
                service.edit(actor,cmd);
                assertEquals(2,links(id));
                assertEquals(1,sourceRefs(id));
                assertEquals("COMPLETE",jdbc.queryForObject("select status from core.notes where id=?",String.class,id));
            } finally { status.setRollbackOnly(); }
        });
        assertEquals(0,links(id));
        assertEquals("RETURNED_FOR_CORRECTION",jdbc.queryForObject("select status from core.notes where id=?",String.class,id));
    }

    @Test void resubmitWithAttachmentAndLinkedExitIsOneAtomicUpdate() {
        UUID id = note(entryType, "RETURNED_FOR_CORRECTION");
        UUID exit = note(exitType, "COMPLETE");
        jdbc.update("""
            update core.notes set return_reason='fix field', review_started_at=now()
            where id=?
            """, id);
        var cmd = command(id, List.of(), List.of(exit),
            new NoteAttachment("evidence.pdf", PDF));
        service.edit(actor, cmd);
        assertEquals("COMPLETE", jdbc.queryForObject(
            "select status from core.notes where id=?", String.class, id));
        assertNull(jdbc.queryForObject(
            "select return_reason from core.notes where id=?", String.class, id));
        assertEquals("RESUBMIT_FOR_REVIEW", jdbc.queryForObject(
            "select action from core.note_review_history where note_id=?",
            String.class, id));
        assertArrayEquals(PDF, jdbc.queryForObject(
            "select attachment_data from core.notes where id=?", byte[].class, id));
        assertEquals(1, count("core.note_attachments", "note_id", id));
        assertEquals(1, links(id));
        assertEquals(1, sourceRefs(id));
        assertEquals(requiredCorrect().size(), count("core.note_field_values", "note_id", id));
        assertEquals(1, jdbc.queryForObject("""
            select count(*) from audit.logs
            where record_id=? and action_type='LINK_NOTES'
            """, Integer.class, id));
        assertEquals(1, jdbc.queryForObject("""
            select count(*) from audit.logs
            where record_id=? and action_type='UPDATE_NOTE'
            """, Integer.class, id));
        assertEquals(1, jdbc.queryForObject("""
            select count(*) from audit.logs
            where record_id=? and action_type='SAVE_INDICATORS'
            """, Integer.class, id));
        assertEquals(1, jdbc.queryForObject("""
            select count(*) from audit.logs
            where action_type='NOTE_ATTACHMENT_UPLOADED'
              and new_value->>'noteId'=?
            """, Integer.class, id.toString()));
    }

    private NoteDraftEditCommand batchCorrection(UUID id, NoteAttachment first, NoteAttachment last) {
        return new NoteDraftEditCommand(id, version(id), "batch progress", true, false,
            requiredCorrect(), last, null, null, null, List.of(first));
    }

    @Test void correctionBatchPreservesHistoricalPrimaryAndRejectsStaleReplay() {
        UUID id = note(entryType, "RETURNED_FOR_CORRECTION");
        jdbc.update("""
            update core.notes set return_reason='fix attachments', attachment_file_name='historical.pdf',
                attachment_content_type='application/pdf', attachment_data=? where id=?
            """, PDF, id);
        byte[] second = "%PDF-1.7\nsecond\n%%EOF\n".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        var cmd = batchCorrection(id, new NoteAttachment("first.pdf", PDF), new NoteAttachment("last.pdf", second));
        assertEquals("RETURNED_FOR_CORRECTION", service.edit(actor, cmd).status().name());
        assertEquals(3, count("core.note_attachments", "note_id", id));
        assertArrayEquals(PDF, jdbc.queryForObject(
            "select file_data from core.note_attachments where note_id=? and file_name='historical.pdf'", byte[].class, id));
        assertArrayEquals(PDF, jdbc.queryForObject(
            "select file_data from core.note_attachments where note_id=? and file_name='first.pdf'", byte[].class, id));
        assertArrayEquals(second, jdbc.queryForObject(
            "select attachment_data from core.notes where id=?", byte[].class, id));
        assertEquals("last.pdf", jdbc.queryForObject(
            "select attachment_file_name from core.notes where id=?", String.class, id));
        assertEquals("fix attachments", jdbc.queryForObject(
            "select return_reason from core.notes where id=?", String.class, id));
        assertThrows(io.github.waleed875.memo.modules.notes.application.NoteDraftEditConflict.class,
            () -> service.edit(actor, cmd));
        assertEquals(3, count("core.note_attachments", "note_id", id));
    }

    @Test void failureOfSecondCorrectionFileRollsBackEntireEdit() {
        UUID id = note(entryType, "RETURNED_FOR_CORRECTION");
        jdbc.update("update core.notes set return_reason='fix', notes='before batch' where id=?", id);
        var cmd = batchCorrection(id, new NoteAttachment("first.pdf", PDF), new NoteAttachment("reject-correction.pdf", PDF));
        var before = version(id);
        jdbc.execute("""
            alter table core.note_attachments add constraint ck_correction_second_file_reject
            check (file_name <> 'reject-correction.pdf') not valid
            """);
        try {
            assertThrows(Exception.class, () -> service.edit(actor, cmd));
            assertEquals(before, version(id));
            assertEquals(0, count("core.note_attachments", "note_id", id));
            assertEquals(0, count("core.note_field_values", "note_id", id));
            assertEquals("before batch", jdbc.queryForObject("select notes from core.notes where id=?", String.class, id));
            assertEquals("fix", jdbc.queryForObject("select return_reason from core.notes where id=?", String.class, id));
        } finally {
            jdbc.execute("alter table core.note_attachments drop constraint if exists ck_correction_second_file_reject");
        }
    }

    @Test void addingCorrectionAttachmentPreservesHistoricalPrimaryAndReturnReason() {
        UUID id = note(entryType, "RETURNED_FOR_CORRECTION");
        String reason = "تصحيح المرفق";
        jdbc.update("""
            update core.notes set return_reason=?, attachment_file_name='historical.pdf',
                attachment_content_type='application/pdf', attachment_data=? where id=?
            """, reason, PDF, id);
        byte[] replacement = "%PDF-1.7\ncorrection\n%%EOF\n".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        var cmd = new NoteDraftEditCommand(id, version(id), "progress", true, false,
            requiredCorrect(), new NoteAttachment("correction.pdf", replacement), null, null);
        assertEquals("RETURNED_FOR_CORRECTION", service.edit(actor, cmd).status().name());
        assertEquals(reason, jdbc.queryForObject("select return_reason from core.notes where id=?", String.class, id));
        assertEquals(2, count("core.note_attachments", "note_id", id));
        assertArrayEquals(PDF, jdbc.queryForObject(
            "select file_data from core.note_attachments where note_id=? and file_name='historical.pdf'", byte[].class, id));
        assertArrayEquals(replacement, jdbc.queryForObject(
            "select attachment_data from core.notes where id=?", byte[].class, id));
    }

    @Test void returnedCorrectionProgressPreservesReasonAndMediaUntilResubmit() {
        UUID id = note(entryType, "RETURNED_FOR_CORRECTION");
        String reason = "تصحيح البيانات قبل إعادة الإرسال";
        jdbc.update("""
            update core.notes set return_reason=?, attachment_data=? where id=?
            """, reason, PDF, id);
        jdbc.update("""
            insert into core.note_review_history(note_id, action, user_id, reason)
            values (?, 'RETURN_FOR_CORRECTION', ?, ?)
            """, id, user, reason);
        var progress = new NoteDraftEditCommand(id, version(id), "correction progress",
            true, false, requiredCorrect());
        var saved = service.edit(actor, progress);
        assertEquals("RETURNED_FOR_CORRECTION", saved.status().name());
        assertEquals("RETURNED_FOR_CORRECTION", jdbc.queryForObject(
            "select status from core.notes where id=?", String.class, id));
        assertEquals(reason, jdbc.queryForObject(
            "select return_reason from core.notes where id=?", String.class, id));
        assertArrayEquals(PDF, jdbc.queryForObject(
            "select attachment_data from core.notes where id=?", byte[].class, id));
        var submit = new NoteDraftEditCommand(id, version(id), "correction complete",
            false, false, requiredCorrect());
        assertEquals("COMPLETE", service.edit(actor, submit).status().name());
        assertNull(jdbc.queryForObject(
            "select return_reason from core.notes where id=?", String.class, id));
        assertEquals(reason, jdbc.queryForObject("""
            select reason from core.note_review_history
            where note_id=? and action='RETURN_FOR_CORRECTION'
            """, String.class, id));
        assertEquals(3, count("core.note_review_history", "note_id", id));
        assertArrayEquals(PDF, jdbc.queryForObject(
            "select attachment_data from core.notes where id=?", byte[].class, id));
    }

    @Test void staleLinkSnapshotDoesNotLoseAnotherSourceReference() {
        UUID id = note(entryType, "DRAFT");
        UUID a = note(exitType, "COMPLETE");
        UUID b = note(exitType, "COMPLETE");
        var cmd = command(id, List.of(), List.of(b), null);
        UUID source = UUID.randomUUID();
        jdbc.update("""
            insert into core.note_sources(id,note_id,source_type,created_by)
            values (?,?,'EXIT',?)
            """, source, id, user);
        jdbc.update("""
            insert into core.note_source_exit_refs(source_id,exit_note_id,reference_order)
            values (?,?,1)
            """, source, a);
        assertThrows(NoteDraftEditConflict.class, () -> service.edit(actor, cmd));
        assertEquals(1, links(id));
        assertEquals(1, sourceRefs(id));
        assertEquals(0, count("core.note_attachments", "note_id", id));
        assertEquals(0, count("core.note_review_history", "note_id", id));
    }

    @Test void auditFailureRollsBackIndicatorsAttachmentLinksAndResubmission() {
        UUID id = note(entryType, "RETURNED_FOR_CORRECTION");
        UUID target = note(exitType, "COMPLETE");
        LocalDateTime before = version(id);
        var cmd = command(id, List.of(), List.of(target),
            new NoteAttachment("proof.pdf", PDF));
        jdbc.execute("""
            alter table audit.logs add constraint ck_owner_draft_fail
            check (action_type <> 'SAVE_INDICATORS') not valid
            """);
        try {
            assertThrows(Exception.class, () -> service.edit(actor, cmd));
            assertEquals("RETURNED_FOR_CORRECTION", jdbc.queryForObject(
                "select status from core.notes where id=?", String.class, id));
            assertEquals("before", jdbc.queryForObject(
                "select notes from core.notes where id=?", String.class, id));
            assertEquals(before, version(id));
            assertEquals(0, count("core.note_field_values", "note_id", id));
            assertEquals(0, count("core.note_attachments", "note_id", id));
            assertEquals(0, links(id));
            assertEquals(0, sourceRefs(id));
            assertEquals(0, count("core.note_review_history", "note_id", id));
        } finally {
            jdbc.execute("alter table audit.logs drop constraint if exists ck_owner_draft_fail");
        }
    }

    private NoteDraftMetadata changedMetadata(UUID companyId, UUID typeId, String number) {
        return new NoteDraftMetadata(number, companyId, typeId, null, null,
            java.time.LocalDate.of(2026, 11, 19),
            java.time.LocalDate.of(2026, 11, 24));
    }

    private NoteDraftEditCommand withMetadata(UUID note, NoteDraftMetadata metadata) {
        return new NoteDraftEditCommand(note, version(note), "changed metadata",
            true, false, requiredCorrect(), null, null, null, metadata);
    }

    @Test void updatesNumberCompanyAndDatesWithAtomicMetadataAudit() {
        UUID id = note(entryType, "DRAFT");
        UUID newCompany = UUID.randomUUID();
        jdbc.update("insert into core.companies(id,name) values (?, 'New company')",
            newCompany);
        var command = withMetadata(id, changedMetadata(newCompany, entryType, "٨١٢٣٤"));
        service.edit(actor, command);
        assertEquals("٨١٢٣٤", jdbc.queryForObject(
            "select note_number from core.notes where id=?", String.class, id));
        assertEquals(81234L, jdbc.queryForObject(
            "select note_number_value from core.notes where id=?", Long.class, id));
        assertEquals(newCompany, jdbc.queryForObject(
            "select company_id from core.notes where id=?", UUID.class, id));
        assertEquals(java.time.LocalDate.of(2026, 11, 19), jdbc.queryForObject(
            "select writing_date from core.notes where id=?", java.time.LocalDate.class, id));
        assertEquals(1, jdbc.queryForObject("""
            select count(*) from audit.logs
            where record_id=? and action_type='UPDATE_NOTE_METADATA'
              and old_value->>'companyId'=?
              and new_value->>'companyId'=?
            """, Integer.class, id, company.toString(), newCompany.toString()));
    }

    @Test void restrictedNumberDateEditPreservesCatalogAndReturnState() {
        UUID id = note(entryType, "RETURNED_FOR_CORRECTION");
        UUID exit = note(exitType, "COMPLETE");
        jdbc.update("update core.notes set return_reason=?, attachment_data=? where id=?",
            "تصحيح الرقم", PDF, id);
        jdbc.update("""
            insert into core.note_links(source_note_id, related_note_id, created_by)
            values (?, ?, ?)
            """, id, exit, user);
        var metadata = new NoteDraftMetadata("٨١٢٣٤٥", company, entryType, null, null,
            java.time.LocalDate.of(2026, 11, 18),
            java.time.LocalDate.of(2026, 11, 24), true);
        assertEquals("RETURNED_FOR_CORRECTION", service.edit(actor, withMetadata(id, metadata)).status().name());
        assertEquals("٨١٢٣٤٥", jdbc.queryForObject(
            "select note_number from core.notes where id=?", String.class, id));
        assertEquals(812345L, jdbc.queryForObject(
            "select note_number_value from core.notes where id=?", Long.class, id));
        assertEquals(java.time.LocalDate.of(2026, 11, 18), jdbc.queryForObject(
            "select writing_date from core.notes where id=?", java.time.LocalDate.class, id));
        assertEquals(company, jdbc.queryForObject(
            "select company_id from core.notes where id=?", UUID.class, id));
        assertEquals("تصحيح الرقم", jdbc.queryForObject(
            "select return_reason from core.notes where id=?", String.class, id));
        assertArrayEquals(PDF, jdbc.queryForObject(
            "select attachment_data from core.notes where id=?", byte[].class, id));
        assertEquals(1, links(id));
        assertEquals(1, sourceRefs(id));
    }

    @Test void restrictedMetadataCannotChangeCatalogOrBypassDuplicateAndDateValidation() {
        UUID id = note(entryType, "DRAFT");
        UUID other = note(entryType, "COMPLETE");
        UUID otherCompany = UUID.randomUUID();
        jdbc.update("insert into core.companies(id,name) values (?, 'Other company')", otherCompany);
        String duplicate = jdbc.queryForObject(
            "select note_number from core.notes where id=?", String.class, other);
        String before = jdbc.queryForObject(
            "select note_number from core.notes where id=?", String.class, id);
        var writing = java.time.LocalDate.of(2026, 11, 20);
        var arrival = java.time.LocalDate.of(2026, 11, 24);
        for (var metadata : List.of(
            new NoteDraftMetadata("81234567", otherCompany, entryType, null, null, writing, arrival, true),
            new NoteDraftMetadata("81234567", company, exitType, null, null, writing, arrival, true),
            new NoteDraftMetadata("81234567", company, entryType, UUID.randomUUID(), null, writing, arrival, true),
            new NoteDraftMetadata("81234567", company, entryType, null, UUID.randomUUID(), writing, arrival, true),
            new NoteDraftMetadata(duplicate, company, entryType, null, null, writing, arrival, true),
            new NoteDraftMetadata("81234567", company, entryType, null, null, arrival, writing, true),
            new NoteDraftMetadata("81234567", company, entryType, null, null, writing, arrival.plusDays(2), true))) {
            assertThrows(NoteSaveValidationException.class, () -> service.edit(actor, withMetadata(id, metadata)));
        }
        assertEquals(before, jdbc.queryForObject(
            "select note_number from core.notes where id=?", String.class, id));
        assertEquals(0, count("core.note_review_history", "note_id", id));
        assertEquals(0, count("audit.logs", "record_id", id));
    }

    @Test void explicitFacilityCorrectionChangesHierarchyWithoutLosingIndicators() {
        UUID id = note(entryType, "DRAFT");
        UUID target = UUID.randomUUID(), factory = UUID.randomUUID(), line = UUID.randomUUID();
        jdbc.update("insert into core.companies(id,name) values (?, 'Facility target')", target);
        jdbc.update("insert into core.factories(id,name,company_id) values (?, 'Factory target', ?)", factory, target);
        jdbc.update("insert into core.production_lines(id,name,factory_id) values (?, 'Line target', ?)", line, factory);
        var first = requiredCorrect().getFirst();
        jdbc.update("""
            insert into core.note_field_values(id,note_id,field_id,field_value,inactive_reason)
            values (?,?,?,1,?)
            """, UUID.randomUUID(), id, first.fieldId(), "ملاحظة محفوظة");
        var indicators = requiredCorrect().stream().map(value -> value.fieldId().equals(first.fieldId())
            ? new NoteDraftEditCommand.IndicatorInput(value.fieldId(), value.value(), "ملاحظة محفوظة")
            : value).toList();
        var meta = new NoteDraftMetadata("81234567", target, entryType, factory, line,
            java.time.LocalDate.of(2026, 11, 20), java.time.LocalDate.of(2026, 11, 24), false, true);
        service.edit(actor, new NoteDraftEditCommand(id, version(id), "after",
            true, false, indicators, null, null, null, meta));
        assertEquals(target, jdbc.queryForObject("select company_id from core.notes where id=?", UUID.class, id));
        assertEquals(factory, jdbc.queryForObject("select factory_id from core.notes where id=?", UUID.class, id));
        assertEquals(line, jdbc.queryForObject("select production_line_id from core.notes where id=?", UUID.class, id));
        assertEquals(entryType, jdbc.queryForObject("select note_type_id from core.notes where id=?", UUID.class, id));
        assertEquals("ملاحظة محفوظة", jdbc.queryForObject("""
            select inactive_reason from core.note_field_values where note_id=? and field_id=?
            """, String.class, id, first.fieldId()));
    }

    @Test void facilityCorrectionRejectsTypeChangeLinksAndStaleIndicatorSet() {
        UUID id = note(entryType, "DRAFT");
        UUID otherCompany = UUID.randomUUID();
        jdbc.update("insert into core.companies(id,name) values (?, 'Other facility')", otherCompany);
        var writing = java.time.LocalDate.of(2026, 11, 20);
        var arrival = java.time.LocalDate.of(2026, 11, 24);
        var changed = new NoteDraftMetadata("81234567", otherCompany, entryType, null, null,
            writing, arrival, false, true);
        assertThrows(NoteSaveValidationException.class, () -> service.edit(actor, withMetadata(id,
            new NoteDraftMetadata("81234567", company, exitType, null, null, writing, arrival, false, true))));
        assertThrows(NoteDraftEditConflict.class, () -> service.edit(actor,
            new NoteDraftEditCommand(id, version(id), "after", true, false, List.of(),
                null, null, null, changed)));
        UUID exit = note(exitType, "COMPLETE");
        jdbc.update("insert into core.note_links(source_note_id, related_note_id, created_by) values (?,?,?)", id, exit, user);
        assertThrows(NoteSaveValidationException.class, () -> service.edit(actor, withMetadata(id, changed)));
        assertEquals(company, jdbc.queryForObject("select company_id from core.notes where id=?", UUID.class, id));
        assertEquals(1, links(id));
        assertEquals(0, count("core.note_review_history", "note_id", id));
    }

    private UUID compatibleTarget(List<UUID> fields) {
        UUID type = UUID.randomUUID();
        jdbc.update("insert into core.note_types(id,code,name_ar,is_active,is_deleted) values (?,?,?,true,false)",
            type, "TEST_" + type.toString().substring(0, 8), "نوع تجريبي");
        int order = 0;
        for (UUID field : fields) {
            jdbc.update("""
                insert into core.note_type_fields(id,note_type_id,field_id,sort_order,is_required,is_active,is_deleted)
                values (?,?,?,?,true,true,false)
                """, UUID.randomUUID(), type, field, ++order);
        }
        return type;
    }

    private NoteDraftEditCommand typeCorrection(UUID id, UUID target,
            List<NoteDraftEditCommand.IndicatorInput> values) {
        String number = jdbc.queryForObject("select note_number from core.notes where id=?", String.class, id);
        var meta = new NoteDraftMetadata(number, company, target, null, null,
            java.time.LocalDate.of(2026, 11, 20), java.time.LocalDate.of(2026, 11, 24),
            false, false, true);
        return new NoteDraftEditCommand(id, version(id), "after", true, false,
            values, null, null, null, meta);
    }

    @Test void compatibleTypeCorrectionPreservesStoredFieldAndAddsUnreviewedField() {
        UUID id = note(entryType, "DRAFT");
        UUID common = requiredCorrect().getFirst().fieldId();
        UUID extra = UUID.randomUUID();
        jdbc.update("insert into core.note_fields(id,code,name_ar,is_active,is_deleted) values (?,?,?,true,false)",
            extra, "TEST_" + extra.toString().substring(0, 8), "بند جديد");
        UUID target = compatibleTarget(List.of(common, extra));
        jdbc.update("""
            insert into core.note_field_values(id,note_id,field_id,field_value,inactive_reason)
            values (?,?,?,2,?)
            """, UUID.randomUUID(), id, common, "ملاحظة محفوظة");
        jdbc.update("update core.notes set attachment_data=? where id=?", PDF, id);
        var values = List.of(new NoteDraftEditCommand.IndicatorInput(common, IndicatorValue.Incorrect, "ملاحظة محفوظة"),
            new NoteDraftEditCommand.IndicatorInput(extra, IndicatorValue.Unreviewed, null));
        assertEquals("DRAFT", service.edit(actor, typeCorrection(id, target, values)).status().name());
        assertEquals(target, jdbc.queryForObject("select note_type_id from core.notes where id=?", UUID.class, id));
        assertEquals("ملاحظة محفوظة", jdbc.queryForObject("""
            select inactive_reason from core.note_field_values where note_id=? and field_id=?
            """, String.class, id, common));
        assertEquals(0, jdbc.queryForObject("""
            select field_value from core.note_field_values where note_id=? and field_id=?
            """, Integer.class, id, extra));
        assertArrayEquals(PDF, jdbc.queryForObject("select attachment_data from core.notes where id=?", byte[].class, id));
        assertEquals(2, count("core.note_field_values", "note_id", id));
    }

    @Test void typeCorrectionRejectsHistoricalLossAndClassifiedOrReturnedNotes() {
        UUID id = note(entryType, "DRAFT");
        UUID common = requiredCorrect().getFirst().fieldId();
        UUID target = compatibleTarget(List.of());
        jdbc.update("""
            insert into core.note_field_values(id,note_id,field_id,field_value,inactive_reason)
            values (?,?,?,2,?)
            """, UUID.randomUUID(), id, common, "لا تحذف");
        assertThrows(NoteDraftEditConflict.class, () -> service.edit(actor, typeCorrection(id, target, List.of())));
        UUID classified = note(entryType, "DRAFT");
        jdbc.update("update core.notes set is_loot=true where id=?", classified);
        assertThrows(NoteSaveValidationException.class, () -> service.edit(actor, typeCorrection(classified, target, List.of())));
        UUID returned = note(entryType, "RETURNED_FOR_CORRECTION");
        jdbc.update("update core.notes set return_reason='fix' where id=?", returned);
        assertThrows(NoteSaveValidationException.class, () -> service.edit(actor, typeCorrection(returned, target, List.of())));
        UUID linked = note(entryType, "DRAFT");
        UUID exit = note(exitType, "COMPLETE");
        jdbc.update("insert into core.note_links(source_note_id, related_note_id, created_by) values (?,?,?)", linked, exit, user);
        assertThrows(NoteSaveValidationException.class, () -> service.edit(actor, typeCorrection(linked, target, List.of())));
        assertEquals(entryType, jdbc.queryForObject("select note_type_id from core.notes where id=?", UUID.class, id));
        assertEquals("لا تحذف", jdbc.queryForObject("select inactive_reason from core.note_field_values where note_id=?", String.class, id));
        assertEquals(0, count("core.note_review_history", "note_id", id));
        assertEquals(1, links(linked));
    }

    @Test void refusesDuplicateNumberWithoutAuditOrMetadataMutation() {
        UUID existing = note(entryType, "COMPLETE");
        UUID edited = note(entryType, "DRAFT");
        String existingNumber = jdbc.queryForObject(
            "select note_number from core.notes where id=?", String.class, existing);
        var cmd = withMetadata(edited, changedMetadata(company, entryType, existingNumber));
        assertThrows(NoteSaveValidationException.class, () -> service.edit(actor, cmd));
        assertEquals("before", jdbc.queryForObject(
            "select notes from core.notes where id=?", String.class, edited));
        assertEquals(0, count("core.note_review_history", "note_id", edited));
        assertEquals(0, jdbc.queryForObject("""
            select count(*) from audit.logs
            where record_id=? and action_type='UPDATE_NOTE_METADATA'
            """, Integer.class, edited));
    }

    @Test void refusesCompanyChangeWhenSourceOrLinkAlreadyExists() {
        UUID edited = note(entryType, "DRAFT");
        UUID exit = note(exitType, "COMPLETE");
        jdbc.update("""
            insert into core.note_links(source_note_id, related_note_id, created_by)
            values (?, ?, ?)
            """, edited, exit, user);
        UUID newCompany = UUID.randomUUID();
        jdbc.update("insert into core.companies(id,name) values (?, 'Another company')",
            newCompany);
        var cmd = withMetadata(edited, changedMetadata(newCompany, entryType, "81234567"));
        assertThrows(NoteSaveValidationException.class, () -> service.edit(actor, cmd));
        assertEquals(company, jdbc.queryForObject(
            "select company_id from core.notes where id=?", UUID.class, edited));
        assertEquals(1, links(edited));
        assertEquals(1, sourceRefs(edited));
    }

    @Test void failingMetadataAuditRollsBackAllFieldsAndNewMetadata() {
        UUID edited = note(entryType, "DRAFT");
        var cmd = withMetadata(edited, changedMetadata(company, entryType, "99000123"));
        LocalDateTime oldVersion = version(edited);
        String oldNumber = jdbc.queryForObject(
            "select note_number from core.notes where id=?", String.class, edited);
        jdbc.execute("""
            alter table audit.logs add constraint ck_metadata_audit_fail
            check (action_type <> 'UPDATE_NOTE_METADATA') not valid
            """);
        try {
            assertThrows(Exception.class, () -> service.edit(actor, cmd));
            assertEquals(oldNumber, jdbc.queryForObject(
                "select note_number from core.notes where id=?", String.class, edited));
            assertEquals("before", jdbc.queryForObject(
                "select notes from core.notes where id=?", String.class, edited));
            assertEquals(oldVersion, version(edited));
            assertEquals(0, count("core.note_field_values", "note_id", edited));
            assertEquals(0, count("core.note_review_history", "note_id", edited));
        } finally {
            jdbc.execute("alter table audit.logs drop constraint if exists ck_metadata_audit_fail");
        }
    }
}
