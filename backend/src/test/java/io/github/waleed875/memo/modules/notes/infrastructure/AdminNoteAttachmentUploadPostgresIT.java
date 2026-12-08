package io.github.waleed875.memo.modules.notes.infrastructure;

import static org.junit.jupiter.api.Assertions.*;

import io.github.waleed875.memo.modules.masterdata.application.MasterDataForbiddenException;
import io.github.waleed875.memo.modules.notes.application.AdminNoteAttachmentUploadRepository;
import io.github.waleed875.memo.modules.notes.application.NoteDraftEditConflict;
import io.github.waleed875.memo.modules.notes.domain.NoteAttachment;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionProxyFactoryBean;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
class AdminNoteAttachmentUploadPostgresIT {
    @Container static final PostgreSQLContainer postgres =
        new PostgreSQLContainer("postgres:16-bookworm")
            .withDatabaseName("admin_attachment_upload_it")
            .withUsername("memo_it").withPassword("test_only");

    static final UUID ADMIN_ROLE = UUID.fromString("e4000000-0000-4000-8000-000000000001");
    static final UUID ENTRY_ROLE = UUID.fromString("e4000000-0000-4000-8000-000000000002");
    static final UUID ADMIN = UUID.fromString("e4000000-0000-4000-8000-000000000003");
    static final UUID ENTRY = UUID.fromString("e4000000-0000-4000-8000-000000000004");
    static final UUID COMPANY = UUID.fromString("e4000000-0000-4000-8000-000000000005");
    static final UUID TYPE = UUID.fromString("e4000000-0000-4000-8000-000000000006");

    JdbcTemplate jdbc;
    AdminNoteAttachmentUploadRepository repository;

    @BeforeEach void init() {
        var ds = new DriverManagerDataSource(postgres.getJdbcUrl(),
            postgres.getUsername(), postgres.getPassword());
        jdbc = new JdbcTemplate(ds);
        jdbc.execute("drop schema if exists audit cascade");
        jdbc.execute("drop schema if exists core cascade");
        jdbc.execute("drop schema if exists auth cascade");
        jdbc.execute("drop schema if exists system cascade");
        new ResourceDatabasePopulator(
            new ClassPathResource("postgres-masterdata-schema.sql"),
            new ClassPathResource("postgres-notes-detail-schema.sql"),
            new ClassPathResource("postgres-notes-create-attachments-links.sql")).execute(ds);
        jdbc.execute("""
            create schema if not exists common;
            create or replace function common.set_updated_at() returns trigger
            language plpgsql as $memo$
            begin new.updated_at = now(); return new; end;
            $memo$;
            create trigger trg_attachment_note_updated
            before update on core.notes for each row
            execute function common.set_updated_at();
            """);

        jdbc.update("""
            insert into auth.roles(id, code, name_ar) values
            (?, 'ADMIN', 'Admin'), (?, 'DATA_ENTRY', 'Entry')
            """, ADMIN_ROLE, ENTRY_ROLE);
        jdbc.update("""
            insert into auth.users(id, username, password_hash, full_name, role_id)
            values (?, 'admin', 'hash', 'Admin', ?), (?, 'entry', 'hash', 'Entry', ?)
            """, ADMIN, ADMIN_ROLE, ENTRY, ENTRY_ROLE);
        jdbc.update("insert into core.companies(id, name) values (?, 'Company')", COMPANY);
        jdbc.update("insert into core.note_types(id, code, name_ar) values (?, 'ENTRY', 'Entry')", TYPE);

        jdbc.update("insert into system.app_settings(key,value) values ('APP_MODE','SERVER') on conflict(key) do update set value=excluded.value");
        var proxy = new TransactionProxyFactoryBean();
        proxy.setTarget(new JdbcAdminNoteAttachmentUploadRepository(jdbc, new io.github.waleed875.memo.modules.masterdata.infrastructure.JdbcMasterDataWriteGate(jdbc, true, "SERVER")));
        proxy.setTransactionManager(new JdbcTransactionManager(ds));
        proxy.setTransactionAttributeSource(new AnnotationTransactionAttributeSource());
        proxy.setProxyInterfaces(new Class<?>[]{AdminNoteAttachmentUploadRepository.class});
        proxy.afterPropertiesSet();
        repository = (AdminNoteAttachmentUploadRepository) proxy.getObject();
    }

    private static byte[] pdf(String marker) {
        return ("%PDF-1.4\n" + marker + "\n%%EOF\n").getBytes(StandardCharsets.US_ASCII);
    }

    private UUID note() {
        UUID id = UUID.randomUUID();
        jdbc.update("""
            insert into core.notes(
                id, company_id, note_type_id, note_number, arrival_at,
                notes, status, created_by, reviewer_id,
                approved_by, approved_at,
                attachment_file_name, attachment_content_type, attachment_data
            ) values (?, ?, ?, '101', date '2026-11-24',
                'untouched', 'APPROVED', ?, ?, ?,
                timestamp '2026-11-24 10:00:00', 'old.pdf', 'application/pdf', ?)
            """, id, COMPANY, TYPE, ENTRY, ENTRY, ENTRY, pdf("old"));
        UUID oldAttachment = UUID.randomUUID();
        jdbc.update("""
            insert into core.note_attachments(
                id, note_id, file_name, content_type, file_data, file_size, created_by)
            values (?, ?, 'old.pdf', 'application/pdf', ?, ?, ?)
            """, oldAttachment, id, pdf("old"), (long)pdf("old").length, ENTRY);
        return id;
    }

    private LocalDateTime version(UUID id) {
        return jdbc.queryForObject("select updated_at from core.notes where id = ?",
            LocalDateTime.class, id);
    }

    private NoteAttachment newAttachment() {
        return new NoteAttachment("new.pdf", pdf("new"));
    }

    private int count(String table, String field, UUID id) {
        return jdbc.queryForObject(
            "select count(*) from " + table + " where " + field + " = ?", Integer.class, id);
    }

    @Test void appendAndReplacePrimaryWithoutDeletingOldHistoryOrWorkflow() {
        UUID id = note();
        var uploaded = repository.upload(id, version(id), newAttachment(), ADMIN);
        assertNotNull(uploaded.attachmentId());
        assertEquals("application/pdf", uploaded.contentType());
        assertEquals(2, count("core.note_attachments", "note_id", id));
        assertEquals("new.pdf", jdbc.queryForObject(
            "select attachment_file_name from core.notes where id = ?", String.class, id));
        assertArrayEquals(pdf("new"), jdbc.queryForObject(
            "select attachment_data from core.notes where id = ?", byte[].class, id));
        assertEquals("APPROVED", jdbc.queryForObject(
            "select status from core.notes where id = ?", String.class, id));
        assertEquals(ENTRY, jdbc.queryForObject(
            "select reviewer_id from core.notes where id = ?", UUID.class, id));
        assertEquals(ENTRY, jdbc.queryForObject(
            "select approved_by from core.notes where id = ?", UUID.class, id));
        assertEquals(0, count("core.note_review_history", "note_id", id));
        assertEquals(1, count("audit.logs", "record_id", id));
        assertEquals("NOTE_ATTACHMENT_UPLOADED", jdbc.queryForObject(
            "select action_type from audit.logs where record_id = ?", String.class, id));
        assertEquals("old.pdf", jdbc.queryForObject(
            "select old_value->>'fileName' from audit.logs where record_id = ?", String.class, id));
        assertEquals(uploaded.attachmentId().toString(), jdbc.queryForObject(
            "select new_value->>'attachmentId' from audit.logs where record_id = ?", String.class, id));
    }

    @Test void appendPreservesHistoricalOnlyPrimaryAndItsOriginalBytes() {
        UUID id = note();
        jdbc.update("delete from core.note_attachments where note_id = ?", id);
        repository.upload(id, version(id), newAttachment(), ADMIN);
        assertEquals(2, count("core.note_attachments", "note_id", id));
        assertArrayEquals(pdf("old"), jdbc.queryForObject(
            "select file_data from core.note_attachments where note_id = ? and file_name = 'old.pdf'",
            byte[].class, id));
        assertEquals(ENTRY, jdbc.queryForObject(
            "select created_by from core.note_attachments where note_id = ? and file_name = 'old.pdf'",
            UUID.class, id));
        assertEquals("new.pdf", jdbc.queryForObject(
            "select attachment_file_name from core.notes where id = ?", String.class, id));
    }

    @Test void sameNameDifferentBytesAreNotDiscardedOnUpload() {
        UUID id = note();
        jdbc.update("update core.notes set attachment_data = ? where id = ?", pdf("distinct"), id);
        repository.upload(id, version(id), newAttachment(), ADMIN);
        assertEquals(3, count("core.note_attachments", "note_id", id));
        assertEquals(2, jdbc.queryForObject(
            "select count(*) from core.note_attachments where note_id = ? and file_name = 'old.pdf'",
            Integer.class, id));
    }

    @Test void staleVersionAndNonAdminDoNotCreateNewAttachments() {
        UUID id = note();
        assertThrows(MasterDataForbiddenException.class,
            () -> repository.upload(id, version(id), newAttachment(), ENTRY));
        assertThrows(NoteDraftEditConflict.class,
            () -> repository.upload(id, LocalDateTime.parse("2020-01-01T00:00:00"),
                newAttachment(), ADMIN));
        assertEquals(1, count("core.note_attachments", "note_id", id));
        assertEquals(0, count("audit.logs", "record_id", id));
    }

    @Test void batchPreservesHistoryAndAppendsAllFilesInOrder() {
        UUID id = note();
        var result = repository.uploadBatch(id, version(id), java.util.List.of(
            newAttachment(), new NoteAttachment("second.pdf",pdf("second"))), ADMIN);
        assertEquals(2,result.size());
        assertNotEquals(result.getFirst().attachmentId(),result.getLast().attachmentId());
        assertEquals(3,count("core.note_attachments","note_id",id));
        assertEquals(2,count("audit.logs","record_id",id));
        assertEquals("second.pdf",jdbc.queryForObject("select attachment_file_name from core.notes where id=?",String.class,id));
        assertEquals("APPROVED",jdbc.queryForObject("select status from core.notes where id=?",String.class,id));
    }

    @Test void failureOnSecondAuditRollsBackWholeBatch() {
        UUID id=note();
        LocalDateTime before=version(id);
        jdbc.execute("""
            alter table audit.logs add constraint reject_second_attachment
            check (coalesce(new_value->>'fileName','') <> 'second.pdf')
            """);
        assertThrows(Exception.class,()->repository.uploadBatch(id,before,java.util.List.of(
            newAttachment(),new NoteAttachment("second.pdf",pdf("second"))),ADMIN));
        assertEquals(1,count("core.note_attachments","note_id",id));
        assertEquals(0,count("audit.logs","record_id",id));
        assertEquals(before,version(id));
        assertArrayEquals(pdf("old"),jdbc.queryForObject("select attachment_data from core.notes where id=?",byte[].class,id));
    }

    private UUID attachmentId(UUID noteId,String name) {
        return jdbc.queryForObject("select id from core.note_attachments where note_id=? and file_name=?",UUID.class,noteId,name);
    }

    @Test void ownerReplaceRequiresEditableOwnedNoteAndExactRevision() {
        UUID id=note(), other=note();
        UUID file=attachmentId(id,"old.pdf"), foreign=attachmentId(other,"old.pdf");
        assertThrows(NoteDraftEditConflict.class,()->repository.replaceOwned(id,file,version(id),newAttachment(),ENTRY));
        jdbc.update("update core.notes set status='DRAFT', created_by=? where id=?",ADMIN,id);
        assertThrows(io.github.waleed875.memo.modules.notes.application.NoteAccessDenied.class,
            ()->repository.replaceOwned(id,file,version(id),newAttachment(),ENTRY));
        jdbc.update("update core.notes set created_by=? where id=?",ENTRY,id);
        assertThrows(MasterDataForbiddenException.class,()->repository.replaceOwned(id,file,version(id),newAttachment(),ADMIN));
        assertThrows(NoteDraftEditConflict.class,()->repository.replaceOwned(id,file,version(id).minusSeconds(1),newAttachment(),ENTRY));
        assertThrows(io.github.waleed875.memo.modules.notes.application.NoteAttachmentNotFound.class,
            ()->repository.replaceOwned(id,foreign,version(id),newAttachment(),ENTRY));
        var result=repository.replaceOwned(id,file,version(id),newAttachment(),ENTRY);
        assertNotEquals(file,result.attachmentId());
        assertEquals(1,count("core.note_attachments","note_id",id));
        assertEquals(1,count("core.note_attachments","note_id",other));
        assertArrayEquals(pdf("new"),jdbc.queryForObject("select attachment_data from core.notes where id=?",byte[].class,id));
        assertEquals("DRAFT",jdbc.queryForObject("select status from core.notes where id=?",String.class,id));
    }

    @Test void replacingSecondaryPreservesPrimaryAndOtherFiles() {
        UUID id=note();
        UUID secondary=attachmentId(id,"old.pdf");
        repository.upload(id,version(id),newAttachment(),ADMIN);
        var result=repository.replace(id,secondary,version(id),new NoteAttachment("replacement.pdf",pdf("replacement")),ADMIN);
        assertNotEquals(secondary,result.attachmentId());
        assertEquals(2,count("core.note_attachments","note_id",id));
        assertEquals(0,count("core.note_attachments","id",secondary));
        assertEquals("new.pdf",jdbc.queryForObject("select attachment_file_name from core.notes where id=?",String.class,id));
        assertArrayEquals(pdf("replacement"),jdbc.queryForObject("select file_data from core.note_attachments where id=?",byte[].class,result.attachmentId()));
        assertEquals("APPROVED",jdbc.queryForObject("select status from core.notes where id=?",String.class,id));
        assertEquals(1,jdbc.queryForObject("select count(*) from audit.logs where record_id=? and action_type='NOTE_ATTACHMENT_REPLACED'",Integer.class,id));
    }

    @Test void replacingPrimaryChangesPrimaryBytesAndKeepsOtherAttachment() {
        UUID id=note();
        UUID old=attachmentId(id,"old.pdf");
        var primary=repository.upload(id,version(id),newAttachment(),ADMIN);
        repository.replace(id,primary.attachmentId(),version(id),new NoteAttachment("replacement.pdf",pdf("replacement")),ADMIN);
        assertEquals(2,count("core.note_attachments","note_id",id));
        assertEquals(1,count("core.note_attachments","id",old));
        assertArrayEquals(pdf("replacement"),jdbc.queryForObject("select attachment_data from core.notes where id=?",byte[].class,id));
    }

    @Test void replacementPreservesDistinctHistoricalPrimaryEvenWithSameFileName() {
        UUID id=note(), selected=attachmentId(id,"old.pdf");
        jdbc.update("update core.notes set attachment_data=? where id=?",pdf("historical"),id);
        var result=repository.replace(id,selected,version(id),newAttachment(),ADMIN);
        assertEquals(2,count("core.note_attachments","note_id",id));
        assertEquals(0,count("core.note_attachments","id",selected));
        assertArrayEquals(pdf("historical"),jdbc.queryForObject(
            "select attachment_data from core.notes where id=?",byte[].class,id));
        assertArrayEquals(pdf("historical"),jdbc.queryForObject(
            "select file_data from core.note_attachments where note_id=? and file_name='old.pdf'",byte[].class,id));
        assertEquals(ENTRY,jdbc.queryForObject(
            "select created_by from core.note_attachments where note_id=? and file_name='old.pdf'",UUID.class,id));
        assertArrayEquals(pdf("new"),jdbc.queryForObject(
            "select file_data from core.note_attachments where id=?",byte[].class,result.attachmentId()));
        assertEquals("false",jdbc.queryForObject(
            "select new_value->>'primaryChanged' from audit.logs where record_id=?",String.class,id));
    }

    @Test void replacementOfOneIdenticalPrimaryCopyKeepsTheOtherAndLegacyBytes() {
        UUID id=note(), selected=attachmentId(id,"old.pdf"), other=UUID.randomUUID();
        jdbc.update("""
            insert into core.note_attachments(id,note_id,file_name,content_type,file_data,file_size,created_by)
            values (?,?,'old.pdf','application/pdf',?,?,?)
            """,other,id,pdf("old"),(long)pdf("old").length,ENTRY);
        var result=repository.replace(id,selected,version(id),newAttachment(),ADMIN);
        assertEquals(2,count("core.note_attachments","note_id",id));
        assertEquals(0,count("core.note_attachments","id",selected));
        assertEquals(1,count("core.note_attachments","id",other));
        assertArrayEquals(pdf("old"),jdbc.queryForObject(
            "select attachment_data from core.notes where id=?",byte[].class,id));
        assertArrayEquals(pdf("new"),jdbc.queryForObject(
            "select file_data from core.note_attachments where id=?",byte[].class,result.attachmentId()));
        assertEquals("false",jdbc.queryForObject(
            "select new_value->>'primaryChanged' from audit.logs where record_id=?",String.class,id));
    }

    @Test void rejectsForeignAttachmentStaleRevisionAndNonAdmin() {
        UUID id=note(),other=note();
        UUID own=attachmentId(id,"old.pdf"),foreign=attachmentId(other,"old.pdf");
        var current=version(id);
        assertThrows(io.github.waleed875.memo.modules.notes.application.NoteAttachmentNotFound.class,
            ()->repository.replace(id,foreign,current,newAttachment(),ADMIN));
        assertThrows(NoteDraftEditConflict.class,()->repository.replace(id,own,current.minusSeconds(1),newAttachment(),ADMIN));
        assertThrows(MasterDataForbiddenException.class,()->repository.replace(id,own,current,newAttachment(),ENTRY));
        assertEquals(1,count("core.note_attachments","note_id",id));
        assertEquals(1,count("core.note_attachments","note_id",other));
        assertEquals(0,count("audit.logs","record_id",id));
    }

    @Test void replacementAuditFailureRestoresOldFileAndRevision() {
        UUID id=note(),old=attachmentId(id,"old.pdf");
        var before=version(id);
        jdbc.execute("alter table audit.logs add constraint reject_replacement check(action_type <> 'NOTE_ATTACHMENT_REPLACED')");
        assertThrows(Exception.class,()->repository.replace(id,old,before,newAttachment(),ADMIN));
        assertEquals(1,count("core.note_attachments","note_id",id));
        assertEquals(1,count("core.note_attachments","id",old));
        assertArrayEquals(pdf("old"),jdbc.queryForObject("select attachment_data from core.notes where id=?",byte[].class,id));
        assertEquals(before,version(id));
        assertEquals(0,count("audit.logs","record_id",id));
    }

    @Test void auditFailureRollsBackPrimaryReplacementAndAttachmentInsert() {
        UUID id = note();
        LocalDateTime before = version(id);
        jdbc.execute("""
            alter table audit.logs add constraint reject_attachment_uploaded
            check (action_type <> 'NOTE_ATTACHMENT_UPLOADED')
            """);
        assertThrows(Exception.class,
            () -> repository.upload(id, version(id), newAttachment(), ADMIN));
        assertEquals("old.pdf", jdbc.queryForObject(
            "select attachment_file_name from core.notes where id = ?", String.class, id));
        assertArrayEquals(pdf("old"), jdbc.queryForObject(
            "select attachment_data from core.notes where id = ?", byte[].class, id));
        assertEquals(1, count("core.note_attachments", "note_id", id));
        assertEquals(0, count("audit.logs", "record_id", id));
        assertEquals(before, version(id));
    }

    @Test void uploadsAndReplacementsRecheckModeWithoutChangingExistingBytes() {
        UUID id=note();
        jdbc.update("update core.notes set status='DRAFT' where id=?",id);
        UUID file=jdbc.queryForObject("select id from core.note_attachments where note_id=?",UUID.class,id);
        var before=version(id);
        new io.github.waleed875.memo.modules.masterdata.infrastructure.JdbcMasterDataWriteGate(jdbc, true, "SERVER").requireWritable();
        jdbc.update("update system.app_settings set value='LOCAL_READONLY' where key='APP_MODE'");
        assertThrows(io.github.waleed875.memo.modules.masterdata.application.MasterDataReadOnlyException.class, () -> repository.upload(id,before,newAttachment(),ADMIN));
        assertThrows(io.github.waleed875.memo.modules.masterdata.application.MasterDataReadOnlyException.class, () -> repository.uploadBatch(id,before,java.util.List.of(newAttachment()),ADMIN));
        assertThrows(io.github.waleed875.memo.modules.masterdata.application.MasterDataReadOnlyException.class, () -> repository.replace(id,file,before,newAttachment(),ADMIN));
        assertThrows(io.github.waleed875.memo.modules.masterdata.application.MasterDataReadOnlyException.class, () -> repository.replaceOwned(id,file,before,newAttachment(),ENTRY));
        assertEquals(before,version(id));
        assertEquals(1,count("core.note_attachments","note_id",id));
        assertArrayEquals(pdf("old"),jdbc.queryForObject("select file_data from core.note_attachments where id=?",byte[].class,file));
        assertEquals(0L,jdbc.queryForObject("select count(*) from audit.logs",Long.class));
    }
}
