package io.github.waleed875.memo.modules.notes.infrastructure;

import static org.junit.jupiter.api.Assertions.*;
import io.github.waleed875.memo.modules.notes.application.IncompleteIndicatorQueueReader.Filter;
import io.github.waleed875.memo.modules.notes.application.CompleteIndicatorCommand;
import io.github.waleed875.memo.modules.notes.application.NoteDraftEditConflict;
import io.github.waleed875.memo.modules.notes.domain.NoteSaveValidationException;
import java.time.LocalDateTime;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import io.github.waleed875.memo.modules.notes.application.NoteAccessDenied;
import java.time.LocalDate;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
class IncompleteIndicatorQueuePostgresIT {
    @Container static final PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:16-bookworm")
        .withDatabaseName("memo_incomplete_it").withUsername("memo_it").withPassword("test_only");
    static final UUID ADMIN=UUID.randomUUID(), REVIEWER=UUID.randomUUID(), ENTRY=UUID.randomUUID(),
        COMPANY=UUID.randomUUID(), TYPE=UUID.randomUUID(), NOTE=UUID.randomUUID(), DELETED=UUID.randomUUID();
    static final UUID ABSENT=UUID.randomUUID(), ZERO=UUID.randomUUID(), EVALUATED=UUID.randomUUID(),
        INACTIVE=UUID.randomUUID(), WRONG_TYPE=UUID.randomUUID();
    static JdbcIncompleteIndicatorQueueReader reader;
    static JdbcCompleteIndicatorRepository writer;
    static JdbcTemplate jdbc;
    static TransactionTemplate transactions;

    @BeforeAll static void init() {
        var ds = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        new ResourceDatabasePopulator(new ClassPathResource("postgres-masterdata-schema.sql"),
            new ClassPathResource("postgres-notes-detail-schema.sql"), new ClassPathResource("postgres-notes-draft-edit-schema.sql")).execute(ds);
        jdbc = new JdbcTemplate(ds);
        jdbc.update("insert into system.app_settings(key,value) values ('APP_MODE','SERVER') on conflict(key) do update set value=excluded.value");
        writer = new JdbcCompleteIndicatorRepository(jdbc, new io.github.waleed875.memo.modules.masterdata.infrastructure.JdbcMasterDataWriteGate(jdbc, true, "SERVER"));
        transactions = new TransactionTemplate(new DataSourceTransactionManager(ds));
        actor(jdbc,ADMIN,"ADMIN");
        actor(jdbc,REVIEWER,"REVIEWER");
        actor(jdbc,ENTRY,"DATA_ENTRY");
        jdbc.update("insert into core.companies(id,name) values (?, 'Test company')",COMPANY);
        jdbc.update("insert into core.note_types(id,code,name_ar) values (?, 'ENTRY','Entry')",TYPE);
        field(jdbc,ABSENT,"ABSENT",true,true,1);
        field(jdbc,ZERO,"ZERO",true,true,2);
        field(jdbc,EVALUATED,"EVALUATED",true,true,3);
        field(jdbc,INACTIVE,"INACTIVE",false,true,4);
        field(jdbc,WRONG_TYPE,"WRONG_TYPE",true,false,5);
        jdbc.update("""
            insert into core.notes(id,company_id,note_type_id,note_number,status,arrival_at,created_by,is_deleted)
            values (?,?,?,'100','HAS_ERRORS',date '2026-12-01',?,false),
                   (?,?,?,'101','HAS_ERRORS',date '2026-12-01',?,true)
            """,NOTE,COMPANY,TYPE,ENTRY,DELETED,COMPANY,TYPE,ENTRY);
        jdbc.update("insert into core.note_field_values(id,note_id,field_id,field_value) values (?,?,?,0),(?,?,?,5)",
            UUID.randomUUID(),NOTE,ZERO,UUID.randomUUID(),NOTE,EVALUATED);
        reader = new JdbcIncompleteIndicatorQueueReader(new NamedParameterJdbcTemplate(ds));
    }
    static void actor(JdbcTemplate jdbc,UUID id,String role) {
        UUID roleId=UUID.randomUUID();
        jdbc.update("insert into auth.roles(id,code,name_ar) values (?,?,?)",roleId,role,role);
        jdbc.update("insert into auth.users(id,username,password_hash,full_name,role_id) values (?,?,'test',?,?)",id,role,role,roleId);
    }
    static void field(JdbcTemplate jdbc,UUID id,String code,boolean active,boolean mapped,int order) {
        jdbc.update("insert into core.note_fields(id,code,name_ar,is_active) values (?,?,?,?)",id,code,code,active);
        if(mapped) jdbc.update("insert into core.note_type_fields(id,note_type_id,field_id,sort_order) values (?,?,?,?)",
            UUID.randomUUID(),TYPE,id,order);
    }
    static Filter filter(int page,int size) { return new Filter(null,null,null,null,null,null,page,size); }

    @Test void originalSemanticsOnlyAbsentAndUnreviewedActiveFields() {
        var result=reader.search(ADMIN,filter(1,20));
        assertEquals(2,result.totalCount());
        assertEquals(Set.of(ABSENT,ZERO),result.items().stream().map(i->i.fieldId()).collect(Collectors.toSet()));
        assertTrue(result.items().stream().allMatch(i->i.noteId().equals(NOTE)&&i.incompleteFieldCount()==2&&i.currentValue().equals("Unreviewed")));
    }
    @Test void pagingClampsAndFilterUsesArrivalDate() {
        var result=reader.search(REVIEWER,filter(99,1));
        assertEquals(2,result.pageNumber());
        assertEquals(2,result.totalPages());
        assertEquals(ZERO,result.items().getFirst().fieldId());
        assertEquals(0,reader.search(REVIEWER,new Filter(null,null,null,null,LocalDate.of(2026,12,2),null,1,20)).totalCount());
        assertEquals(1,reader.search(REVIEWER,new Filter(COMPANY,TYPE,ABSENT,ENTRY,null,null,1,20)).totalCount());
    }
    @Test void textSearchRunsBeforePaginationAndPreservesNoteFieldCount() {
        assertEquals(ABSENT,reader.search(REVIEWER,filter(1,1)).items().getFirst().fieldId());
        var result=reader.search(REVIEWER,new Filter(null,null,null,null,null,null,99,1,"  zErO  "));
        assertEquals(1,result.totalCount());
        assertEquals(1,result.totalPages());
        assertEquals(1,result.pageNumber());
        assertEquals(ZERO,result.items().getFirst().fieldId());
        assertEquals(2,result.items().getFirst().incompleteFieldCount());
        assertEquals(1,result.items().getFirst().queueTotalCount());
        assertEquals(2,reader.search(ADMIN,new Filter(null,null,null,null,null,null,1,20,"test company")).totalCount());
        assertEquals(2,reader.search(ADMIN,new Filter(null,null,null,null,null,null,1,20,"100")).totalCount());
        assertEquals(0,reader.search(ADMIN,new Filter(null,null,null,null,null,null,1,20,"%_")).totalCount());
    }
    private static LocalDateTime revision() {
        return jdbc.queryForObject("select updated_at from core.notes where id=?",LocalDateTime.class,NOTE);
    }

    @Test void completionUpdatesOneFieldAndWritesHistoryWithoutChangingWorkflow() {
        // Roll back this scenario so the original read fixtures stay independent.
        transactions.executeWithoutResult(tx -> {
            var command = new CompleteIndicatorCommand(NOTE,ABSENT,2,revision(),"  سبب الاختبار  ");
            writer.complete(command,REVIEWER);
            assertEquals(2,jdbc.queryForObject("select field_value from core.note_field_values where note_id=? and field_id=?",Integer.class,NOTE,ABSENT));
            assertEquals("سبب الاختبار",jdbc.queryForObject("select inactive_reason from core.note_field_values where note_id=? and field_id=?",String.class,NOTE,ABSENT));
            assertEquals("HAS_ERRORS",jdbc.queryForObject("select status from core.notes where id=?",String.class,NOTE));
            assertEquals(1,jdbc.queryForObject("select count(*) from audit.logs where record_id=? and action_type='COMPLETE_UNREVIEWED_FIELD'",Integer.class,NOTE));
            assertEquals(1,jdbc.queryForObject("select count(*) from core.note_review_history where note_id=? and action='COMPLETE_UNREVIEWED_FIELD'",Integer.class,NOTE));
            assertEquals(1,reader.search(ADMIN,filter(1,20)).totalCount());
            tx.setRollbackOnly();
        });
    }

    @Test void rejectsStaleAlreadyEvaluatedInactiveAndUnauthorizedWrites() {
        var current=revision();
        assertThrows(NoteDraftEditConflict.class,()->transactions.executeWithoutResult(tx ->
            writer.complete(new CompleteIndicatorCommand(NOTE,ZERO,1,current.minusSeconds(1),null),ADMIN)));
        assertThrows(NoteDraftEditConflict.class,()->transactions.executeWithoutResult(tx ->
            writer.complete(new CompleteIndicatorCommand(NOTE,EVALUATED,1,current,null),ADMIN)));
        assertThrows(NoteDraftEditConflict.class,()->transactions.executeWithoutResult(tx ->
            writer.complete(new CompleteIndicatorCommand(NOTE,INACTIVE,1,current,null),ADMIN)));
        assertThrows(NoteAccessDenied.class,()->transactions.executeWithoutResult(tx ->
            writer.complete(new CompleteIndicatorCommand(NOTE,ZERO,1,current,null),ENTRY)));
        assertThrows(NoteSaveValidationException.class,()->new CompleteIndicatorCommand(NOTE,ZERO,3,current," "));
        assertEquals(2,reader.search(ADMIN,filter(1,20)).totalCount());
        assertEquals(0,jdbc.queryForObject("select count(*) from audit.logs where record_id=?",Integer.class,NOTE));
    }

    @Test void dataEntryAndUnknownUsersAreDenied() {
        assertThrows(NoteAccessDenied.class,()->reader.search(ENTRY,filter(1,20)));
        assertThrows(NoteAccessDenied.class,()->reader.search(UUID.randomUUID(),filter(1,20)));
    }

    @Test void completionRechecksModeAndKeepsQueueReadable() {
        var before=revision();
        var command=new CompleteIndicatorCommand(NOTE,ZERO,1,before,null);
        new io.github.waleed875.memo.modules.masterdata.infrastructure.JdbcMasterDataWriteGate(jdbc, true, "SERVER").requireWritable();
        jdbc.update("update system.app_settings set value='LOCAL_READONLY' where key='APP_MODE'");
        try {
            assertThrows(io.github.waleed875.memo.modules.masterdata.application.MasterDataReadOnlyException.class, () -> transactions.executeWithoutResult(tx -> writer.complete(command,REVIEWER)));
            assertEquals(before,revision());
            assertEquals(2,reader.search(ADMIN,filter(1,20)).totalCount());
            assertEquals(0,jdbc.queryForObject("select count(*) from audit.logs where record_id=?",Integer.class,NOTE));
        } finally {
            jdbc.update("update system.app_settings set value='SERVER' where key='APP_MODE'");
        }
    }
}
