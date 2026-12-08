package io.github.waleed875.memo.modules.notes.infrastructure;

import static org.junit.jupiter.api.Assertions.*;

import io.github.waleed875.memo.modules.notes.application.AdminNoteLinkSyncCommand;
import io.github.waleed875.memo.modules.notes.application.AdminNoteLinkSyncRepository;
import io.github.waleed875.memo.modules.notes.application.NoteDraftEditConflict;
import io.github.waleed875.memo.modules.notes.domain.NoteSaveValidationException;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionProxyFactoryBean;

/**
 * Unlike the small Testcontainers fixture, these tests exercise the real
 * JDBC adapter with all original C# migrations 001-070 and triggers installed.
 *
 * The dedicated GitHub Actions workflow provisions a disposable PostgreSQL 16
 * database. Tests never apply migrations and never connect to production.
 */
@EnabledIfEnvironmentVariable(named = "MEMO_FULL_LEGACY_SCHEMA", matches = "true")
class LegacyFullSchemaNoteLinkSyncTest {
    private JdbcTemplate jdbc;
    private AdminNoteLinkSyncRepository repository;
    private UUID admin;
    private UUID company;
    private UUID entryType;
    private UUID exitType;

    @BeforeEach
    void setUp() {
        var dataSource = new DriverManagerDataSource(
            "jdbc:postgresql://" + System.getenv("PGHOST") + ":" + System.getenv("PGPORT")
                + "/" + System.getenv("PGDATABASE"),
            System.getenv("PGUSER"), System.getenv("PGPASSWORD"));
        jdbc = new JdbcTemplate(dataSource);
        admin = jdbc.queryForObject("""
            select u.id from auth.users u join auth.roles r on r.id = u.role_id
             where r.code = 'ADMIN' and u.is_active and not u.is_deleted
             order by u.created_at limit 1
            """, UUID.class);
        entryType = jdbc.queryForObject(
            "select id from core.note_types where code = 'ENTRY'", UUID.class);
        exitType = jdbc.queryForObject(
            "select id from core.note_types where code = 'EXIT'", UUID.class);
        assertNotNull(admin);
        assertNotNull(entryType);
        assertNotNull(exitType);
        company = UUID.randomUUID();
        jdbc.update("insert into core.companies(id, name) values (?, 'Full schema test company')", company);

        jdbc.update("insert into system.app_settings(key,value) values ('APP_MODE','SERVER') on conflict(key) do update set value=excluded.value");
        var proxy = new TransactionProxyFactoryBean();
        proxy.setTarget(new JdbcAdminNoteLinkSyncRepository(jdbc, new NamedParameterJdbcTemplate(dataSource),
            new io.github.waleed875.memo.modules.masterdata.infrastructure.JdbcMasterDataWriteGate(jdbc, true, "SERVER")));
        proxy.setTransactionManager(new JdbcTransactionManager(dataSource));
        proxy.setTransactionAttributeSource(new AnnotationTransactionAttributeSource());
        proxy.setProxyInterfaces(new Class<?>[]{AdminNoteLinkSyncRepository.class});
        proxy.afterPropertiesSet();
        repository = (AdminNoteLinkSyncRepository) proxy.getObject();
    }

    private UUID note(UUID companyId, UUID noteType, boolean loot) {
        UUID id = UUID.randomUUID();
        String numericNumber = Long.toString(
            100_000L + Math.floorMod(id.getMostSignificantBits(), 1_000_000_000L));
        jdbc.update("""
            insert into core.notes(
                id, note_number, note_number_normalized, note_type_id,
                company_id, writing_date, arrival_at, created_by, status, is_loot)
            values (?, ?, ?, ?, ?, current_date, current_date, ?, 'COMPLETE', ?)
            """, id, numericNumber, numericNumber, noteType, companyId, admin, loot);
        return id;
    }
    private UUID entry() { return note(company, entryType, false); }
    private UUID exit() { return note(company, exitType, false); }

    private LocalDateTime revision(UUID noteId) {
        return jdbc.queryForObject(
            "select updated_at from core.notes where id = ?", LocalDateTime.class, noteId);
    }
    private List<UUID> currentLinks(UUID noteId) {
        return jdbc.query("""
            select case when source_note_id = ? then related_note_id
                        else source_note_id end
            from core.note_links
            where source_note_id = ? or related_note_id = ?
            order by 1
            """, (rs, index) -> rs.getObject(1, UUID.class),
            noteId, noteId, noteId);
    }
    private AdminNoteLinkSyncCommand command(UUID noteId, UUID... exits) {
        return new AdminNoteLinkSyncCommand(
            noteId, revision(noteId), currentLinks(noteId), List.of(exits));
    }
    private int linkCount(UUID entry, UUID exit) {
        return jdbc.queryForObject("""
            select count(*) from core.note_links
             where (source_note_id = ? and related_note_id = ?)
                or (source_note_id = ? and related_note_id = ?)
            """, Integer.class, entry, exit, exit, entry);
    }
    private int sourceRefCount(UUID entry, UUID exit) {
        return jdbc.queryForObject("""
            select count(*) from core.note_source_exit_refs r
              join core.note_sources s on s.id = r.source_id
             where s.note_id = ? and r.exit_note_id = ?
            """, Integer.class, entry, exit);
    }
    private int compatibleCount(UUID entry, UUID exit) {
        return jdbc.queryForObject("""
            select count(*) from core.v_note_links_compat
             where (source_note_id = ? and related_note_id = ?)
                or (source_note_id = ? and related_note_id = ?)
            """, Integer.class, entry, exit, exit, entry);
    }
    private int audits(UUID note) {
        return jdbc.queryForObject("""
            select count(*) from audit.logs
             where record_id = ? and action_type in ('LINK_NOTES', 'UNLINK_NOTES')
            """, Integer.class, note);
    }

    private void assertMechanismCounts(String query, int linked, int unlinked, String percentage, Object... args) {
        var row = jdbc.queryForMap(query,args);
        assertEquals(linked, ((Number)row.get("linked_entry_notes")).intValue());
        assertEquals(unlinked, ((Number)row.get("unlinked_entry_notes")).intValue());
        assertEquals(0, new java.math.BigDecimal(percentage).compareTo(
            (java.math.BigDecimal)row.get("link_efficiency_percentage")));
    }

    @Test
    void transferMechanismCountsOnceAcrossReportsAndUnlinkedSearch() throws Exception {
        var path=java.nio.file.Path.of("database/spring-migrations/002_entry_transfer_link_guard.sql");
        if (!java.nio.file.Files.exists(path)) path=java.nio.file.Path.of("..").resolve(path);
        String migration=java.nio.file.Files.readString(path);
        UUID transferType=jdbc.queryForObject("select id from core.note_types where code='TRANSFER'",UUID.class);
        UUID exitOnly=entry(), mixed=entry(), transferOnly=entry(), loot=note(company,entryType,true);
        UUID unlinked=entry(), lostCounterpart=entry();
        UUID x1=exit(), x2=exit(), t1=note(company,transferType,false),
            late=note(company,transferType,false), deleted=note(company,transferType,false);
        java.time.LocalDate today=jdbc.queryForObject("select current_date - 1",java.time.LocalDate.class);
        jdbc.update("update core.notes set arrival_at=?, writing_date=?, created_at=cast(? as date)::timestamp where company_id=? and id<>?",today,today,today,company,late);
        repository.sync(command(exitOnly,x1),admin);
        repository.sync(command(mixed,x2),admin);
        String v2="select * from reporting.fn_company_metrics_v2(?,?,?)";
        String v4="select * from reporting.fn_company_metrics_snapshot_v4(?,?,?,?,'ArrivalDate')";
        String filtered="select * from reporting.fn_company_metrics_snapshot_v4_filtered(?,?,?,null,null,?,null,?,'ArrivalDate')";
        assertMechanismCounts(v2,3,3,"50",company,today,today);
        var tx=new org.springframework.transaction.support.TransactionTemplate(
            new JdbcTransactionManager(java.util.Objects.requireNonNull(jdbc.getDataSource())));
        tx.executeWithoutResult(status -> {
            try {
                jdbc.execute(migration);
                repository.sync(command(mixed,x2,t1),admin);
                repository.sync(command(transferOnly,late),admin);
                repository.sync(command(lostCounterpart,deleted),admin);
                jdbc.update("update core.notes set is_deleted=true where id=?",deleted);
                assertMechanismCounts(v2,4,2,"66.67",company,today,today);
                assertMechanismCounts(v4,4,2,"66.67",company,today,today,null);
                assertMechanismCounts(v4,3,3,"50",company,today,today,today);
                assertMechanismCounts(filtered,4,2,"66.67",company,today,today,entryType,null);
                assertMechanismCounts(filtered,3,3,"50",company,today,today,entryType,today);
                assertMechanismCounts("select * from reporting.fn_company_month_series_v4(?,?,?,?,'ArrivalDate')",3,3,"50",
                    company,today,today,today);
                var advanced=jdbc.queryForMap("select * from reporting.fn_company_advanced_metrics(?,?,?)",company,today,today);
                assertEquals(6,((Number)advanced.get("entry_notes")).intValue());
                assertEquals(2,((Number)advanced.get("unlinked_entry_notes")).intValue());
                assertEquals(0,new java.math.BigDecimal("66.67").compareTo(
                    (java.math.BigDecimal)advanced.get("mechanism_efficiency_index")));
                var search=new JdbcNoteSearchReader(new NamedParameterJdbcTemplate(jdbc));
                var criteria=new io.github.waleed875.memo.modules.notes.domain.NoteSearchCriteria(
                    null,company,null,null,entryType,null,null,today,today,"ArrivalDate",null,true,null,null,today,1,100);
                assertEquals(java.util.Set.of(unlinked,lostCounterpart,transferOnly),search.search(criteria).items().stream()
                    .map(io.github.waleed875.memo.modules.notes.domain.NoteSearchItem::noteId).collect(java.util.stream.Collectors.toSet()));
                assertTrue(jdbc.queryForObject("select reporting.fn_entry_mechanism_compliant(?,null)",Boolean.class,loot));
            } finally { status.setRollbackOnly(); }
        });
        assertFalse(TransferLinkCapability.enabled(jdbc));
        assertMechanismCounts(v2,3,3,"50",company,today,today);
    }

    @Test
    void transferUpgradePreservesExistingInvoiceBytesAndInvalidatesStaleSourceSnapshots() throws Exception {
        var path=java.nio.file.Path.of("database/spring-migrations/002_entry_transfer_link_guard.sql");
        if (!java.nio.file.Files.exists(path)) path=java.nio.file.Path.of("..").resolve(path);
        String migration=java.nio.file.Files.readString(path);
        var store=new JdbcNoteSourceStore(jdbc,new NamedParameterJdbcTemplate(jdbc), new io.github.waleed875.memo.modules.masterdata.infrastructure.JdbcMasterDataWriteGate(jdbc, true, "SERVER"));
        UUID transferType=jdbc.queryForObject("select id from core.note_types where code='TRANSFER'",UUID.class);
        UUID billed=entry(), related=entry(), x=exit(), x2=exit(), t=note(company,transferType,false);
        UUID t2=note(company,transferType,false);
        byte[] pdf="%PDF-1.7\ninvoice\n%%EOF\n".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        var invoiceDraft=new io.github.waleed875.memo.modules.notes.domain.NoteSourceDraft(
            io.github.waleed875.memo.modules.notes.domain.NoteSourceType.Invoice,null,null,List.of(),List.of(
                new io.github.waleed875.memo.modules.notes.domain.NoteSourceDraft.Invoice("INV-7",null,null,
                    new io.github.waleed875.memo.modules.notes.domain.NoteAttachment("invoice.pdf",pdf))));
        var tx=new org.springframework.transaction.support.TransactionTemplate(
            new JdbcTransactionManager(java.util.Objects.requireNonNull(jdbc.getDataSource())));
        tx.executeWithoutResult(status -> {
            try {
                // Existing data is inserted on the original schema before the upgrade.
                store.save(billed,admin,false,invoiceDraft);
                repository.sync(command(related,x),admin);
                var original=store.read(billed,admin,false).orElseThrow();
                UUID invoice=original.invoices().getFirst().id();
                var old=store.read(related,admin,false).orElseThrow();
                String stale=old.id()+":"+old.updatedAt();
                jdbc.execute(migration);
                jdbc.execute(migration); // reapplying the same candidate is safe
                assertEquals(original,store.read(billed,admin,false).orElseThrow());
                assertEquals(1,linkCount(related,x));
                repository.sync(command(billed,t),admin);
                assertEquals(original,store.read(billed,admin,false).orElseThrow());
                assertArrayEquals(pdf,jdbc.queryForObject("select attachment_data from core.note_source_invoices where id=?",byte[].class,invoice));
                assertThrows(NoteSaveValidationException.class,()->repository.sync(command(billed,t,x2),admin));
                assertEquals(0,linkCount(billed,x2));
                assertEquals(1,linkCount(billed,t));
                assertArrayEquals(pdf,jdbc.queryForObject("select attachment_data from core.note_source_invoices where id=?",byte[].class,invoice));
                repository.sync(command(related,x,x2,t2),admin);
                var latest=store.read(related,admin,false).orElseThrow();
                assertNotEquals(stale,latest.id()+":"+latest.updatedAt());
                assertEquals(2,latest.exitReferences().size());
                var conflict=io.github.waleed875.memo.modules.notes.application.NoteCreateConflict.class;
                assertThrows(conflict,()->store.remove(related,admin,false,stale));
                var loot=new io.github.waleed875.memo.modules.notes.domain.NoteSourceDraft(
                    io.github.waleed875.memo.modules.notes.domain.NoteSourceType.Loot,null,"loot",List.of(),List.of(),
                    latest.id()+":"+latest.updatedAt());
                assertThrows(conflict,()->store.save(related,admin,false,loot));
                assertEquals(1,linkCount(related,t2));
                store.remove(related,admin,false,latest.id()+":"+latest.updatedAt());
                assertTrue(store.read(related,admin,false).isEmpty());
                assertEquals(0,linkCount(related,x));
                assertEquals(0,linkCount(related,x2));
                assertEquals(1,linkCount(related,t2));
            } finally { status.setRollbackOnly(); }
        });
        assertFalse(TransferLinkCapability.enabled(jdbc));
        assertEquals(0,linkCount(billed,t));
        assertTrue(store.read(billed,admin,false).isEmpty());
    }

    @Test
    void candidateTransferGuardPreservesExitSourceAndRejectsWrongPairs() throws Exception {
        // Only the disposable full-schema test applies the candidate; always roll
        // it back so the legacy golden-master tests retain their original schema.
        var path = java.nio.file.Path.of("database/spring-migrations/002_entry_transfer_link_guard.sql");
        if (!java.nio.file.Files.exists(path)) path = java.nio.file.Path.of("..").resolve(path);
        String migration = java.nio.file.Files.readString(path);
        UUID transferType = jdbc.queryForObject("select id from core.note_types where code='TRANSFER'", UUID.class);
        UUID e=entry(), x=exit(), t=note(company,transferType,false), t2=note(company,transferType,false);
        UUID anotherCompany=UUID.randomUUID();
        jdbc.update("insert into core.companies(id,name) values (?,'Transfer foreign company')",anotherCompany);
        UUID foreign=note(anotherCompany,transferType,false), deleted=note(company,transferType,false);
        jdbc.update("update core.notes set is_deleted=true where id=?",deleted);
        repository.sync(command(e,x),admin);
        var named = new NamedParameterJdbcTemplate(jdbc);
        var candidateReader = new JdbcCreateNoteLinkCandidateReader(named);
        var snapshotReader = new JdbcNoteLinkSnapshotReader(named);
        String transferNumber = jdbc.queryForObject("select note_number from core.notes where id=?",String.class,t);
        assertFalse(TransferLinkCapability.enabled(jdbc));
        assertTrue(candidateReader.search(admin,company,entryType,transferNumber).stream().noneMatch(c -> c.noteId().equals(t)));
        assertThrows(NoteSaveValidationException.class,()->repository.sync(command(e,x,t),admin));
        var transaction = new org.springframework.transaction.support.TransactionTemplate(
            new JdbcTransactionManager(java.util.Objects.requireNonNull(jdbc.getDataSource())));
        transaction.executeWithoutResult(status -> {
            try {
                jdbc.execute(migration);
                assertTrue(TransferLinkCapability.enabled(jdbc));
                assertTrue(candidateReader.search(admin,company,entryType,transferNumber).stream().anyMatch(c -> c.noteId().equals(t)));
                assertTrue(snapshotReader.find(e,admin).orElseThrow().candidates().stream().anyMatch(c -> c.noteId().equals(t)));
                assertTrue(snapshotReader.find(t,admin).orElseThrow().canChange());
                assertEquals(1,repository.sync(command(e,x,t),admin).added());
                jdbc.update("insert into core.note_links(source_note_id,related_note_id,created_by) values (?,?,?)",t2,e,admin);
                assertEquals(1,linkCount(e,t));
                assertEquals(1,compatibleCount(e,t));
                assertEquals(1,linkCount(e,t2));
                assertEquals(0,sourceRefCount(e,t));
                assertEquals(1,sourceRefCount(e,x));
                for (UUID[] pair:List.of(new UUID[]{e,foreign},new UUID[]{x,t},new UUID[]{e,deleted},new UUID[]{t,t2})) {
                    Object savepoint=status.createSavepoint();
                    try {
                        assertThrows(org.springframework.dao.DataIntegrityViolationException.class,()->
                            jdbc.update("insert into core.note_links(source_note_id,related_note_id,created_by) values (?,?,?)",pair[0],pair[1],admin));
                    } finally {
                        status.rollbackToSavepoint(savepoint);
                        status.releaseSavepoint(savepoint);
                    }
                }
                assertEquals(1,repository.sync(command(e,x,t2),admin).removed());
                assertEquals(0,linkCount(e,t));
                assertEquals(1,sourceRefCount(e,x));
                assertEquals(1,linkCount(e,t2));
            } finally {
                status.setRollbackOnly();
            }
        });
        assertEquals(0,linkCount(e,t2));
        assertEquals(1,sourceRefCount(e,x));
        assertThrows(org.springframework.dao.DataIntegrityViolationException.class,()->
            jdbc.update("insert into core.note_links(source_note_id,related_note_id,created_by) values (?,?,?)",e,t,admin));
    }

    @Test
    void javaLinkReplacementPropagatesThroughOriginal063And070Triggers() {
        UUID entry = entry(), a = exit(), b = exit(), c = exit();
        var first = repository.sync(command(entry, a, b), admin);
        assertEquals(2, first.added());
        for (UUID id : List.of(a, b)) {
            assertEquals(1, linkCount(entry, id));
            assertEquals(1, sourceRefCount(entry, id));
            assertEquals(1, compatibleCount(entry, id));
        }
        LocalDateTime version = revision(entry);
        var noOp = repository.sync(command(entry, a, b), admin);
        assertEquals(0, noOp.added());
        assertEquals(0, noOp.removed());
        assertEquals(version, revision(entry));
        var replaced = repository.sync(command(entry, b, c), admin);
        assertEquals(1, replaced.added());
        assertEquals(1, replaced.removed());
        assertEquals(0, sourceRefCount(entry, a));
        assertEquals(0, linkCount(entry, a));
        for (UUID id : List.of(b, c)) {
            assertEquals(1, linkCount(entry, id));
            assertEquals(1, sourceRefCount(entry, id));
            assertEquals(1, compatibleCount(entry, id));
        }
        assertEquals(4, audits(entry));
        var cleared = repository.sync(command(entry), admin);
        assertEquals(2, cleared.removed());
        for (UUID id : List.of(b, c)) {
            assertEquals(0, linkCount(entry, id));
            assertEquals(0, sourceRefCount(entry, id));
        }
        assertEquals(6, audits(entry));
    }

    @Test
    void sourceSideOperationsAreSeenByJavaThenSafelyReconciled() {
        UUID e = entry(), a = exit(), b = exit();
        UUID sourceId = UUID.randomUUID();
        jdbc.update("""
            insert into core.note_sources(id, note_id, source_type, created_by)
            values (?, ?, 'EXIT', ?)
            """, sourceId, e, admin);
        jdbc.update("""
            insert into core.note_source_exit_refs(source_id, exit_note_id, reference_order)
            values (?, ?, 1)
            """, sourceId, a);
        assertEquals(1, linkCount(e, a));
        assertEquals(1, compatibleCount(e, a));
        var synced = repository.sync(command(e, b), admin);
        assertEquals(1, synced.added());
        assertEquals(1, synced.removed());
        assertEquals(0, linkCount(e, a));
        assertEquals(0, sourceRefCount(e, a));
        assertEquals(1, linkCount(e, b));
        assertEquals(1, sourceRefCount(e, b));
        assertEquals(1, compatibleCount(e, b));
        jdbc.update("""
            delete from core.note_source_exit_refs
            where source_id = ? and exit_note_id = ?
            """, sourceId, b);
        assertEquals(0, linkCount(e, b));
        assertEquals(0, sourceRefCount(e, b));
        assertEquals(0, compatibleCount(e, b));
    }

    @Test
    void auditErrorRollsBackBothJavaLinksAndLegacyTriggerSideEffects() {
        UUID e = entry(), x = exit();
        LocalDateTime before = revision(e);
        String constraintName = "ck_reject_link_full_schema";
        jdbc.execute("""
            alter table audit.logs add constraint ck_reject_link_full_schema
            check (action_type <> 'LINK_NOTES') not valid
            """);
        try {
            assertThrows(Exception.class, () -> repository.sync(command(e, x), admin));
            assertEquals(0, linkCount(e, x));
            assertEquals(0, sourceRefCount(e, x));
            assertEquals(0, audits(e));
            assertEquals(before, revision(e));
        } finally {
            jdbc.execute("alter table audit.logs drop constraint if exists " + constraintName);
        }
    }

    @Test
    void twoJavaWritersWithSameRevisionCannotBothCommit() throws Exception {
        UUID e = entry(), a = exit(), b = exit();
        LocalDateTime version = revision(e);
        var first = new AdminNoteLinkSyncCommand(e, version, List.of(), List.of(a));
        var second = new AdminNoteLinkSyncCommand(e, version, List.of(), List.of(b));
        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch ready = new CountDownLatch(2), start = new CountDownLatch(1);
        AtomicInteger accepted = new AtomicInteger(), conflicts = new AtomicInteger();
        try {
            Callable<Void> taskA = () -> {
                ready.countDown();
                start.await(10, TimeUnit.SECONDS);
                try { repository.sync(first, admin); accepted.incrementAndGet(); }
                catch (NoteDraftEditConflict expected) { conflicts.incrementAndGet(); }
                return null;
            };
            Callable<Void> taskB = () -> {
                ready.countDown();
                start.await(10, TimeUnit.SECONDS);
                try { repository.sync(second, admin); accepted.incrementAndGet(); }
                catch (NoteDraftEditConflict expected) { conflicts.incrementAndGet(); }
                return null;
            };
            var aFuture = pool.submit(taskA);
            var bFuture = pool.submit(taskB);
            assertTrue(ready.await(10, TimeUnit.SECONDS));
            start.countDown();
            aFuture.get(20, TimeUnit.SECONDS);
            bFuture.get(20, TimeUnit.SECONDS);
            assertEquals(1, accepted.get());
            assertEquals(1, conflicts.get());
            assertEquals(1, linkCount(e, a) + linkCount(e, b));
            assertEquals(1, sourceRefCount(e, a) + sourceRefCount(e, b));
            assertEquals(1, audits(e));
        } finally {
            start.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    void rejectsCrossCompanyAndSameSideBeforeAnyDatabaseWrites() {
        UUID e = entry(), otherEntry = entry();
        UUID otherCompanyId = UUID.randomUUID();
        jdbc.update("insert into core.companies(id,name) values (?, 'Foreign')",
            otherCompanyId);
        UUID foreignExit = note(otherCompanyId, exitType, false);
        assertThrows(NoteSaveValidationException.class,
            () -> repository.sync(command(e, otherEntry), admin));
        assertThrows(NoteSaveValidationException.class,
            () -> repository.sync(command(e, foreignExit), admin));
        assertEquals(0, audits(e));
        assertEquals(0, linkCount(e, otherEntry));
        assertEquals(0, linkCount(e, foreignExit));
    }

    @Test
    void directSourceAdditionMakesPreviouslyReadEmptySnapshotStale() {
        UUID e = entry(), a = exit(), b = exit();
        LocalDateTime observedRevision = revision(e);
        var stale = new AdminNoteLinkSyncCommand(
            e, observedRevision, List.of(), List.of(b));

        UUID source = UUID.randomUUID();
        jdbc.update("""
            insert into core.note_sources(id, note_id, source_type, created_by)
            values (?, ?, 'EXIT', ?)
            """, source, e, admin);
        jdbc.update("""
            insert into core.note_source_exit_refs(source_id, exit_note_id, reference_order)
            values (?, ?, 1)
            """, source, a);

        assertThrows(NoteDraftEditConflict.class,
            () -> repository.sync(stale, admin));
        assertEquals(1, linkCount(e, a));
        assertEquals(1, sourceRefCount(e, a));
        assertEquals(0, linkCount(e, b));
        assertEquals(0, sourceRefCount(e, b));
        assertEquals(0, audits(e));

        var result = repository.sync(command(e, a, b), admin);
        assertEquals(1, result.added());
        assertEquals(0, result.removed());
        assertEquals(1, linkCount(e, a));
        assertEquals(1, linkCount(e, b));
        assertEquals(1, sourceRefCount(e, b));
    }

    @Test
    void directSourceDeletionRejectsStaleReplacement() {
        UUID e = entry(), a = exit(), b = exit();
        UUID source = UUID.randomUUID();
        jdbc.update("""
            insert into core.note_sources(id, note_id, source_type, created_by)
            values (?, ?, 'EXIT', ?)
            """, source, e, admin);
        jdbc.update("""
            insert into core.note_source_exit_refs(source_id, exit_note_id, reference_order)
            values (?, ?, 1)
            """, source, a);
        var stale = new AdminNoteLinkSyncCommand(
            e, revision(e), List.of(a), List.of(b));
        jdbc.update("""
            delete from core.note_source_exit_refs
            where source_id = ? and exit_note_id = ?
            """, source, a);
        assertThrows(NoteDraftEditConflict.class,
            () -> repository.sync(stale, admin));
        assertEquals(0, linkCount(e, a));
        assertEquals(0, linkCount(e, b));
        assertEquals(0, sourceRefCount(e, a));
        assertEquals(0, sourceRefCount(e, b));
        assertEquals(0, audits(e));
    }

    @Test
    void parallelSourceCommitBeforeJavaReplacementRequiresRefresh() throws Exception {
        UUID e = entry(), a = exit(), b = exit();
        var stale = new AdminNoteLinkSyncCommand(
            e, revision(e), List.of(), List.of(b));
        UUID source = UUID.randomUUID();
        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        CountDownLatch legacyCommitted = new CountDownLatch(1);
        try {
            var legacy = pool.submit((Callable<Void>) () -> {
                ready.countDown();
                start.await(10, TimeUnit.SECONDS);
                jdbc.update("""
                    insert into core.note_sources(id, note_id, source_type, created_by)
                    values (?, ?, 'EXIT', ?)
                    """, source, e, admin);
                jdbc.update("""
                    insert into core.note_source_exit_refs(source_id, exit_note_id, reference_order)
                    values (?, ?, 1)
                    """, source, a);
                legacyCommitted.countDown();
                return null;
            });
            var javaCommand = pool.submit((Callable<Void>) () -> {
                ready.countDown();
                start.await(10, TimeUnit.SECONDS);
                assertTrue(legacyCommitted.await(10, TimeUnit.SECONDS));
                assertThrows(NoteDraftEditConflict.class,
                    () -> repository.sync(stale, admin));
                return null;
            });
            assertTrue(ready.await(10, TimeUnit.SECONDS));
            start.countDown();
            legacy.get(20, TimeUnit.SECONDS);
            javaCommand.get(20, TimeUnit.SECONDS);
            assertEquals(1, linkCount(e, a));
            assertEquals(1, sourceRefCount(e, a));
            assertEquals(0, linkCount(e, b));
            assertEquals(0, audits(e));
        } finally {
            start.countDown();
            legacyCommitted.countDown();
            pool.shutdownNow();
        }
    }
}
