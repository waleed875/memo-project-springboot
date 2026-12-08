package io.github.waleed875.memo.modules.notes.infrastructure;

import static org.junit.jupiter.api.Assertions.*;

import io.github.waleed875.memo.modules.notes.application.AdminNoteLinkSyncCommand;
import io.github.waleed875.memo.modules.notes.application.AdminNoteLinkSyncRepository;
import io.github.waleed875.memo.modules.notes.application.NoteDraftEditConflict;
import io.github.waleed875.memo.modules.notes.application.NoteSourceStore;
import io.github.waleed875.memo.modules.notes.domain.NoteSourceDraft;
import io.github.waleed875.memo.modules.notes.domain.NoteSourceType;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionProxyFactoryBean;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Runs only on the disposable cloned upgrade database, after all legacy tests.
 * The migration is committed; both writers use real independent transactions.
 */
@EnabledIfEnvironmentVariable(named = "MEMO_TRANSFER_UPGRADE_SCHEMA", matches = "true")
class TransferUpgradeConcurrencyTest {
    private JdbcTemplate jdbc;
    private JdbcTransactionManager manager;
    private NoteSourceStore sources;
    private AdminNoteLinkSyncRepository links;
    private UUID admin, company, entryType, exitType, transferType;

    @BeforeEach void setUp() {
        assertEquals("memo_transfer_upgrade", System.getenv("PGDATABASE"), "Never upgrade a non-disposable database");
        assertEquals("127.0.0.1", System.getenv("PGHOST"));
        var ds = new DriverManagerDataSource(
            "jdbc:postgresql://" + System.getenv("PGHOST") + ":" +
                System.getenv("PGPORT") + "/" + System.getenv("PGDATABASE"),
            System.getenv("PGUSER"), System.getenv("PGPASSWORD"));
        jdbc = new JdbcTemplate(ds);
        manager = new JdbcTransactionManager(ds);
        jdbc.update("insert into system.app_settings(key,value) values ('APP_MODE','SERVER') on conflict(key) do update set value=excluded.value");
        var gate = new io.github.waleed875.memo.modules.masterdata.infrastructure.JdbcMasterDataWriteGate(jdbc, true, "SERVER");
        var sourceProxy = new TransactionProxyFactoryBean();
        sourceProxy.setTarget(new JdbcNoteSourceStore(
            jdbc, new NamedParameterJdbcTemplate(ds), gate));
        sourceProxy.setTransactionManager(manager);
        sourceProxy.setTransactionAttributeSource(new AnnotationTransactionAttributeSource());
        sourceProxy.setProxyInterfaces(new Class<?>[]{NoteSourceStore.class});
        sourceProxy.afterPropertiesSet();
        sources = (NoteSourceStore) sourceProxy.getObject();

        var linkProxy = new TransactionProxyFactoryBean();
        linkProxy.setTarget(new JdbcAdminNoteLinkSyncRepository(
            jdbc, new NamedParameterJdbcTemplate(ds), gate));
        linkProxy.setTransactionManager(manager);
        linkProxy.setTransactionAttributeSource(new AnnotationTransactionAttributeSource());
        linkProxy.setProxyInterfaces(new Class<?>[]{AdminNoteLinkSyncRepository.class});
        linkProxy.afterPropertiesSet();
        links = (AdminNoteLinkSyncRepository) linkProxy.getObject();

        admin = jdbc.queryForObject("""
            select u.id from auth.users u join auth.roles r on r.id=u.role_id
            where r.code='ADMIN' and u.is_active and not u.is_deleted
            order by u.created_at limit 1
            """, UUID.class);
        entryType = jdbc.queryForObject(
            "select id from core.note_types where code='ENTRY'", UUID.class);
        exitType = jdbc.queryForObject(
            "select id from core.note_types where code='EXIT'", UUID.class);
        transferType = jdbc.queryForObject("select id from core.note_types where code='TRANSFER'",UUID.class);
        company = UUID.randomUUID();
        jdbc.update("insert into core.companies(id,name) values (?,'Spring lock test company')",company);
    }

    UUID memo(UUID type) {
        UUID id=UUID.randomUUID();
        String number=Long.toString(
            100000L+Math.floorMod(id.getMostSignificantBits(),1000000000L));
        jdbc.update("""
            insert into core.notes(id,note_number,note_number_normalized,
                note_type_id,company_id,writing_date,arrival_at,created_by,status,is_loot)
            values (?,?,?,?,?,current_date,current_date,?,'COMPLETE',false)
            """,id,number,number,type,company,admin);
        return id;
    }

    AdminNoteLinkSyncCommand emptySnapshot(UUID e,UUID target) {
        LocalDateTime version=jdbc.queryForObject(
            "select updated_at from core.notes where id=?",LocalDateTime.class,e);
        return new AdminNoteLinkSyncCommand(e,version,List.of(),List.of(target));
    }

    NoteSourceDraft exitSource(UUID... ids) {
        var references=java.util.stream.IntStream.range(0,ids.length)
            .mapToObj(i->new NoteSourceDraft.ExitReference(ids[i],i+1)).toList();
        return new NoteSourceDraft(NoteSourceType.Exit,null,null,references,List.of());
    }

    int linkCount(UUID e,UUID x) {
        return jdbc.queryForObject("""
            select count(*) from core.note_links
             where (source_note_id=? and related_note_id=?)
                or (source_note_id=? and related_note_id=?)
            """,Integer.class,e,x,x,e);
    }

    int refCount(UUID e,UUID x) {
        return jdbc.queryForObject("""
            select count(*) from core.note_source_exit_refs r
             join core.note_sources s on s.id=r.source_id
             where s.note_id=? and r.exit_note_id=?
            """,Integer.class,e,x);
    }

    private void waitForRelease(CountDownLatch release) {
        try {
            if (!release.await(15,TimeUnit.SECONDS)) throw new IllegalStateException("writer release timeout");
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(ex);
        }
    }

    private String token(UUID entry) {
        var source=sources.read(entry,admin,false).orElseThrow();
        return source.id()+":"+source.updatedAt();
    }

    private AdminNoteLinkSyncCommand snapshot(UUID entry, List<UUID> before, List<UUID> desired) {
        var version=jdbc.queryForObject("select updated_at from core.notes where id=?",LocalDateTime.class,entry);
        return new AdminNoteLinkSyncCommand(entry,version,before,desired);
    }

    private void race(Runnable winner, Runnable rejected) throws Exception {
        var pool=Executors.newFixedThreadPool(2);
        var applied=new CountDownLatch(1);
        var release=new CountDownLatch(1);
        var started=new CountDownLatch(1);
        try {
            var first=pool.submit((Callable<Void>)()->{
                new TransactionTemplate(manager).executeWithoutResult(status->{
                    winner.run();
                    applied.countDown();
                    waitForRelease(release);
                });
                return null;
            });
            assertTrue(applied.await(10,TimeUnit.SECONDS));
            var second=pool.submit((Callable<Void>)()->{
                started.countDown();
                rejected.run();
                return null;
            });
            assertTrue(started.await(5,TimeUnit.SECONDS));
            assertThrows(TimeoutException.class,()->second.get(350,TimeUnit.MILLISECONDS));
            release.countDown();
            first.get(15,TimeUnit.SECONDS);
            second.get(15,TimeUnit.SECONDS);
        } finally {
            release.countDown();
            pool.shutdownNow();
            assertTrue(pool.awaitTermination(20,TimeUnit.SECONDS));
        }
    }

    @Test
    void committedUpgradePreservesDataAndSerializesBothWriterOrders() throws Exception {
        assertFalse(TransferLinkCapability.enabled(jdbc));
        UUID e=memo(entryType), x=memo(exitType), x2=memo(exitType), t=memo(transferType);
        UUID billed=memo(entryType), invoiceTransfer=memo(transferType);
        byte[] pdf="%PDF-1.7\nupgrade invoice\n%%EOF\n".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        sources.save(e,admin,false,exitSource(x));
        sources.save(billed,admin,false,new NoteSourceDraft(NoteSourceType.Invoice,null,null,List.of(),
            List.of(new NoteSourceDraft.Invoice("UPGRADE-1",null,"before upgrade",
                new io.github.waleed875.memo.modules.notes.domain.NoteAttachment("invoice.pdf",pdf)))));
        var original=sources.read(billed,admin,false).orElseThrow();
        UUID invoiceId=original.invoices().getFirst().id();
        var before=sources.read(e,admin,false).orElseThrow();
        var path=java.nio.file.Path.of("database/spring-migrations/002_entry_transfer_link_guard.sql");
        if (!java.nio.file.Files.exists(path)) path=java.nio.file.Path.of("..").resolve(path);
        String migration=java.nio.file.Files.readString(path);
        new TransactionTemplate(manager).executeWithoutResult(status->jdbc.execute(migration));
        assertTrue(TransferLinkCapability.enabled(jdbc));
        new TransactionTemplate(manager).executeWithoutResult(status->jdbc.execute(migration));
        assertEquals(original,sources.read(billed,admin,false).orElseThrow());
        assertEquals(before,sources.read(e,admin,false).orElseThrow());
        assertEquals(1,refCount(e,x));

        String stale=token(e);
        var add=snapshot(e,List.of(x),List.of(x,x2,t));
        // Link writer holds the advisory lock while its source revision is uncommitted.
        race(()->links.sync(add,admin),()->assertThrows(
            io.github.waleed875.memo.modules.notes.application.NoteCreateConflict.class,
            ()->sources.remove(e,admin,false,stale)));
        assertEquals(1,linkCount(e,x2));
        assertEquals(1,linkCount(e,t));
        assertEquals(1,refCount(e,x2));
        assertEquals(0,refCount(e,t));
        assertNotEquals(stale,token(e));

        var staleLinks=snapshot(e,List.of(x,x2,t),List.of(x,t));
        String fresh=token(e);
        // Source writer wins: remove only EXIT source refs, leave TRANSFER.
        race(()->sources.remove(e,admin,false,fresh),()->assertThrows(NoteDraftEditConflict.class,
            ()->links.sync(staleLinks,admin)));
        assertTrue(sources.read(e,admin,false).isEmpty());
        assertEquals(0,linkCount(e,x));
        assertEquals(0,linkCount(e,x2));
        assertEquals(1,linkCount(e,t));

        links.sync(snapshot(billed,List.of(),List.of(invoiceTransfer)),admin);
        assertEquals(original,sources.read(billed,admin,false).orElseThrow());
        assertArrayEquals(pdf,jdbc.queryForObject(
            "select attachment_data from core.note_source_invoices where id=?",byte[].class,invoiceId));
    }
}
