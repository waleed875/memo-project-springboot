package io.github.waleed875.memo.modules.audit.infrastructure;

import static org.junit.jupiter.api.Assertions.*;
import io.github.waleed875.memo.modules.audit.application.*;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataForbiddenException;
import java.time.LocalDate;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionProxyFactoryBean;
import org.testcontainers.junit.jupiter.api.Container;
import org.testcontainers.junit.jupiter.api.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
class AuditLogPostgresIT {
    @Container static final PostgreSQLContainer postgres=new PostgreSQLContainer("postgres:16-bookworm")
        .withDatabaseName("memo_audit_it").withUsername("memo_it").withPassword("test_only");
    private JdbcTemplate jdbc;
    private AuditLogReader reader;
    private final UUID admin=UUID.randomUUID(),entry=UUID.randomUUID(),company=UUID.randomUUID(),foreign=UUID.randomUUID(),note=UUID.randomUUID();
    @BeforeEach void setup() {
        var ds=new DriverManagerDataSource(postgres.getJdbcUrl(),postgres.getUsername(),postgres.getPassword());
        jdbc=new JdbcTemplate(ds);
        for(String schema:List.of("audit","core","auth","system"))jdbc.execute("drop schema if exists "+schema+" cascade");
        new ResourceDatabasePopulator(new ClassPathResource("postgres-masterdata-schema.sql")).execute(ds);
        jdbc.execute("alter table core.notes add column note_number varchar(200),add column note_number_normalized varchar(200)");
        UUID ar=UUID.randomUUID(),er=UUID.randomUUID();
        jdbc.update("insert into auth.roles(id,code,name_ar) values (?,'ADMIN','Admin'),(?,'DATA_ENTRY','Entry')",ar,er);
        jdbc.update("insert into auth.users(id,username,password_hash,full_name,role_id) values (?,'admin','secret-test','Admin',?),(?,'entry','secret-test','Entry',?)",admin,ar,entry,er);
        jdbc.update("insert into core.companies(id,name) values (?,'Company A'),(?,'Company B')",company,foreign);
        jdbc.update("insert into core.notes(id,company_id,note_number,note_number_normalized,is_deleted) values (?,?,'00-12','0012',true)",note,company);
        jdbc.update("""
            insert into audit.logs(id,user_id,action_type,schema_name,table_name,record_id,description,created_at,new_value)
            values (9007199254740993,?,'CREATE_NOTE','core','notes',?,'literal 50% complete','2026-11-24 23:59:59',cast(? as jsonb)),
                   (9007199254740994,?,'DATA_ENTRY_DUPLICATE_ATTEMPT','core','notes',null,'attempt','2026-11-24 23:59:59',cast(? as jsonb)),
                   (9007199254740995,?,'CREATE_NOTE','core','notes',null,'next day','2026-11-25 00:00:00',cast(? as jsonb)),
                   (9007199254740996,null,'SYSTEM_EVENT','system','app_settings',null,'system event','2026-11-24 00:00:00',null)
            """,admin,note,"{\"password_hash\":\"never-return\"}",entry,
            "{\"CompanyId\":\""+company+"\",\"normalizedNumber\":\"0012\",\"noteNumber\":\"0012\",\"company\":\"Company A\"}",
            admin,"{\"CompanyId\":\""+foreign+"\"}");
        var proxy=new TransactionProxyFactoryBean();
        proxy.setTarget(new JdbcAuditLogReader(new NamedParameterJdbcTemplate(ds)));
        proxy.setTransactionManager(new JdbcTransactionManager(ds));
        proxy.setTransactionAttributeSource(new AnnotationTransactionAttributeSource());
        proxy.setProxyInterfaces(new Class<?>[]{AuditLogReader.class});
        proxy.afterPropertiesSet();
        reader=(AuditLogReader)proxy.getObject();
    }
    private AuditLogFilter filter(UUID user,String action,String classification,UUID c,String number,String description,boolean attempts,String table,int page,int size){
        LocalDate day=LocalDate.of(2026,11,24);
        return new AuditLogFilter(user,action,classification,c,number,description,attempts,table,day,day,page,size);
    }
    @Test void stablePaginationAndHistoricalDeletedNoteAndUnlinkedAttempt(){
        var first=reader.search(admin,filter(null,null,null,company,"00-12",null,false,"core.notes",1,1));
        assertEquals(2,first.totalCount());assertEquals(2,first.totalPages());
        assertEquals("9007199254740994",first.items().getFirst().id());
        assertNull(first.items().getFirst().noteId());
        assertEquals("0012",first.items().getFirst().noteNumber());
        assertEquals("Company A",first.items().getFirst().companyName());
        var last=reader.search(admin,filter(null,null,null,company,"00-12",null,false,"core.notes",99,1));
        assertEquals(2,last.pageNumber());assertEquals(note,last.items().getFirst().noteId());
        assertEquals("9007199254740993",last.items().getFirst().id());
        assertEquals("00-12",last.items().getFirst().noteNumber());
        assertEquals(1,reader.search(admin,filter(entry,null,"DATA_ENTRY_DUPLICATE_ATTEMPT",company,null,null,true,null,1,25)).totalCount());
        assertEquals(1,reader.search(admin,filter(null,"CREATE_NOTE",null,null,null,"50%",false,"notes",1,25)).totalCount());
        assertEquals(0,reader.search(admin,filter(null,null,null,null,null,"%",false,"system.app_settings",1,25)).totalCount());
        assertEquals(List.of("CREATE_NOTE","DATA_ENTRY_DUPLICATE_ATTEMPT","SYSTEM_EVENT"),reader.actions(admin));
        assertEquals(4L,jdbc.queryForObject("select count(*) from audit.logs",Long.class));
        assertEquals("never-return",jdbc.queryForObject("select new_value->>'password_hash' from audit.logs where id=9007199254740993",String.class));
    }
    @Test void revokedAdminAndOtherRolesAreDeniedBeforeAuditQuery(){
        var f=filter(null,null,null,null,null,null,false,null,1,25);
        assertThrows(MasterDataForbiddenException.class,()->reader.search(entry,f));
        assertThrows(MasterDataForbiddenException.class,()->reader.actions(entry));
        jdbc.update("update auth.users set is_active=false where id=?",admin);
        assertThrows(MasterDataForbiddenException.class,()->reader.search(admin,f));
        assertThrows(MasterDataForbiddenException.class,()->reader.actions(admin));
    }
}
