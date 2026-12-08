package io.github.waleed875.memo.modules.audit.infrastructure;

import static org.junit.jupiter.api.Assertions.*;

import io.github.waleed875.memo.modules.audit.application.AuditLogFilter;
import io.github.waleed875.memo.modules.audit.application.AuditLogPage;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataForbiddenException;
import io.github.waleed875.memo.modules.notes.domain.NoteNumberNormalizer;
import java.time.LocalDate;
import java.util.HashSet;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Source-contract comparison with original C# AuditLogFilterIntegrationTests.
 * Runs on replayed 001-070 schema. This does not execute the C# service.
 * Fixtures roll back together; transaction isolation is covered separately by
 * AuditLogPostgresIT. Synthetic volume is not a production benchmark.
 */
@EnabledIfEnvironmentVariable(named = "MEMO_FULL_LEGACY_SCHEMA", matches = "true")
class LegacyFullSchemaAuditLogParityTest {
    private static final LocalDate DAY = LocalDate.of(2026, 11, 24);
    private JdbcTemplate jdbc;
    private JdbcAuditLogReader reader;
    private TransactionTemplate transactions;
    private UUID admin, entry, company, note;
    private String marker;

    @BeforeEach void setup() {
        var ds = new DriverManagerDataSource(
            "jdbc:postgresql://" + System.getenv("PGHOST") + ":" +
                System.getenv("PGPORT") + "/" + System.getenv("PGDATABASE"),
            System.getenv("PGUSER"), System.getenv("PGPASSWORD"));
        jdbc = new JdbcTemplate(ds);
        reader = new JdbcAuditLogReader(new NamedParameterJdbcTemplate(ds));
        transactions = new TransactionTemplate(new JdbcTransactionManager(ds));
    }

    private void seed() {
        admin = UUID.randomUUID();
        entry = UUID.randomUUID();
        company = UUID.randomUUID();
        note = UUID.randomUUID();
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        marker = "I-FILTER-" + suffix;
        UUID adminRole = jdbc.queryForObject("select id from auth.roles where code='ADMIN'", UUID.class);
        UUID entryRole = jdbc.queryForObject("select id from auth.roles where code='DATA_ENTRY'", UUID.class);
        UUID type = jdbc.queryForObject("select id from core.note_types where code='ENTRY'", UUID.class);
        jdbc.update("""
            insert into auth.users(id,username,password_hash,full_name,role_id,must_change_password)
            values (?,?,'test-only-no-login','Audit Admin',?,false),
                   (?,?,'test-only-no-login','Audit Entry',?,false)
            """, admin,"audit_admin_"+suffix,adminRole,entry,"audit_entry_"+suffix,entryRole);
        jdbc.update("insert into core.companies(id,name) values (?,?)",company,"Audit "+suffix);
        jdbc.update("""
            insert into core.notes(id,note_number,note_number_normalized,note_type_id,
                company_id,arrival_at,status,created_by,updated_by)
            values (?,?,?,?,?,date '2026-11-24','DRAFT',?,?)
            """,note,marker,NoteNumberNormalizer.normalize(marker),type,company,entry,entry);
        add("DATA_ENTRY_DUPLICATE_ATTEMPT",note,"attempt one");
        add("COMPANY_RESEND",note,"resend");
        add("CREATE_NOTE",note,"create");
        add("LOGIN",entry,"login");
        add("DATA_ENTRY_DUPLICATE_ATTEMPT",note,"attempt two");
    }

    private void add(String action, UUID record, String description) {
        String schema = action.equals("LOGIN") ? "auth" : "core";
        String table = action.equals("LOGIN") ? "users" : "notes";
        jdbc.update("""
            insert into audit.logs(user_id,action_type,schema_name,table_name,record_id,
                description,created_at,new_value)
            values (?,?,?,?,?,?,timestamp '2026-11-24 23:59:59',
                case when ? in ('DATA_ENTRY_DUPLICATE_ATTEMPT','COMPANY_RESEND')
                     then jsonb_build_object('CompanyId',cast(? as text),'normalizedNumber',cast(? as text),'noteNumber',cast(? as text))
                     else null end)
            """,entry,action,schema,table,record,marker+" "+description,
            action,company.toString(),NoteNumberNormalizer.normalize(marker),marker);
    }

    private AuditLogFilter filter(UUID user,String classification,UUID companyId,String number,
            String description,boolean attempts,int page,int size) {
        return new AuditLogFilter(user,null,classification,companyId,number,description,attempts,null,DAY,DAY,page,size);
    }

    @Test void originalFilterAcceptanceOnReplayedSchema() {
        transactions.executeWithoutResult(tx -> {
            try {
                seed();
                var attempts=reader.search(admin,filter(entry,null,null,null,marker,true,1,20));
                assertEquals(2,attempts.totalCount());
                assertTrue(attempts.items().stream().allMatch(i->i.actionType().equals("DATA_ENTRY_DUPLICATE_ATTEMPT")));
                var byNumber=reader.search(admin,filter(entry,null,company,marker.replace("-"," / "),marker,false,1,20));
                assertEquals(4,byNumber.totalCount());
                assertTrue(byNumber.items().stream().allMatch(i->note.equals(i.noteId())));
                assertEquals(1,reader.search(admin,filter(entry,"COMPANY_RESEND",null,null,marker,false,1,20)).totalCount());
                assertEquals(1,reader.search(admin,filter(entry,null,null,null,marker+" create",false,1,20)).totalCount());
                var first=reader.search(admin,filter(entry,null,null,null,marker,false,1,2));
                var second=reader.search(admin,filter(entry,null,null,null,marker,false,2,2));
                assertEquals(5,first.totalCount());
                assertEquals(3,first.totalPages());
                assertEquals(2,first.items().size());
                assertEquals(2,second.items().size());
                var ids=new HashSet<>(first.items().stream().map(AuditLogPage.Item::id).toList());
                assertTrue(second.items().stream().noneMatch(i->ids.contains(i.id())));
                assertTrue(reader.actions(admin).contains("COMPANY_RESEND"));
                assertThrows(MasterDataForbiddenException.class,()->reader.search(entry,filter(null,null,null,null,null,false,1,20)));
                assertThrows(MasterDataForbiddenException.class,()->reader.actions(entry));
            } finally {
                tx.setRollbackOnly();
            }
        });
    }

    @Test void boundedPagesRemainCorrectWithOneHundredThousandSyntheticAuditRows() {
        transactions.executeWithoutResult(tx -> {
            try {
                seed();
                jdbc.update("""
                    insert into audit.logs(user_id,action_type,schema_name,table_name,record_id,description,created_at)
                    select ?,'CREATE_NOTE','core','notes',?, ?,timestamp '2026-11-24 12:00:00'
                    from generate_series(1,100000)
                    """,entry,note,marker+" bulk");
                long started=System.nanoTime();
                var first=reader.search(admin,filter(entry,null,company,marker,marker+" bulk",false,1,200));
                var last=reader.search(admin,filter(entry,null,company,marker,marker+" bulk",false,500,200));
                long elapsedMs=(System.nanoTime()-started)/1_000_000;
                System.out.println("Synthetic audit 100000 rows, first and last page elapsed ms: "+elapsedMs);
                assertEquals(100000,first.totalCount());
                assertEquals(500,first.totalPages());
                assertEquals(200,first.items().size());
                assertEquals(200,last.items().size());
                assertEquals(500,last.pageNumber());
                var ids=new HashSet<>(first.items().stream().map(AuditLogPage.Item::id).toList());
                assertTrue(last.items().stream().noneMatch(i->ids.contains(i.id())));
            } finally {
                tx.setRollbackOnly();
            }
        });
    }
}
