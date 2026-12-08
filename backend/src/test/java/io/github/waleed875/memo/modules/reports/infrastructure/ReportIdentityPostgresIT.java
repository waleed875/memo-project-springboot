package io.github.waleed875.memo.modules.reports.infrastructure;

import static org.junit.jupiter.api.Assertions.*;
import io.github.waleed875.memo.modules.reports.application.*;
import io.github.waleed875.memo.modules.identity.application.UserProfile;
import io.github.waleed875.memo.modules.masterdata.application.*;
import java.nio.file.Files;
import java.nio.file.Path;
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
class ReportIdentityPostgresIT {
    @Container static final PostgreSQLContainer postgres=new PostgreSQLContainer("postgres:16-bookworm")
        .withDatabaseName("memo_report_identity_it").withUsername("memo_it").withPassword("test_only");
    private JdbcTemplate jdbc;
    private ReportCenterService service;
    private ReportIdentityStore store;
    private MasterDataWriteGate gate;
    private final UUID admin=UUID.randomUUID(),entry=UUID.randomUUID();
    private UserProfile actor(UUID id,String role) { return new UserProfile(id,"test","Test",role); }

    @BeforeEach void setup() throws Exception {
        var ds=new DriverManagerDataSource(postgres.getJdbcUrl(),postgres.getUsername(),postgres.getPassword());
        jdbc=new JdbcTemplate(ds);
        for(String schema:new String[]{"system","audit","core","auth"}) jdbc.execute("drop schema if exists "+schema+" cascade");
        new ResourceDatabasePopulator(new ClassPathResource("postgres-masterdata-schema.sql")).execute(ds);
        for(String file:new String[]{"043_add_report_identity_settings.sql","044_expand_report_identity_bilingual.sql"}) {
            Path path=Path.of("database","migrations",file);
            if(!Files.exists(path)) path=Path.of("..").resolve(path);
            jdbc.execute(Files.readString(path));
        }
        UUID ar=UUID.randomUUID(),er=UUID.randomUUID();
        jdbc.update("insert into auth.roles(id,code,name_ar) values (?,'ADMIN','Admin'),(?,'DATA_ENTRY','Entry')",ar,er);
        jdbc.update("insert into auth.users(id,username,password_hash,full_name,role_id) values (?,'admin','x','Admin',?),(?,'entry','x','Entry',?)",admin,ar,entry,er);
        jdbc.update("insert into system.app_settings(key,value) values ('APP_MODE','SERVER') on conflict(key) do update set value=excluded.value");
        gate=new io.github.waleed875.memo.modules.masterdata.infrastructure.JdbcMasterDataWriteGate(jdbc,true,"SERVER");
        var proxy=new TransactionProxyFactoryBean();
        proxy.setTarget(new JdbcReportIdentityStore(jdbc,gate));
        proxy.setTransactionManager(new JdbcTransactionManager(ds));
        proxy.setTransactionAttributeSource(new AnnotationTransactionAttributeSource());
        proxy.setProxyInterfaces(new Class<?>[]{ReportIdentityStore.class});
        proxy.afterPropertiesSet();
        store=(ReportIdentityStore)proxy.getObject();
        service=new ReportCenterService(store,gate);
    }

    private ReportIdentity edited(ReportIdentity original,String city) {
        return new ReportIdentity(" الجمهورية العربية السورية ","Syrian Arab Republic"," وزارة ","Ministry","مؤسسة","Organization",
            "إدارة 1","Level 1","إدارة 2","Level 2","إدارة 3","Level 3","جهة الإصدار",city,original.updatedAt(),entry);
    }

    @Test void allBilingualFieldsPersistAndAuditUsesServerActor() {
        var before=service.read(actor(entry,"DATA_ENTRY"));
        var saved=service.save(actor(admin,"ADMIN"),edited(before," دمشق "));
        assertEquals("دمشق",saved.defaultCity());
        assertEquals("وزارة",saved.ministryName());
        assertEquals("إدارة 3",saved.administrativeLevelThree());
        assertEquals("Level 3",saved.administrativeLevelThreeEnglish());
        assertEquals("جهة الإصدار",saved.issuingEntityName());
        assertEquals(admin,saved.updatedBy());
        assertTrue(saved.updatedAt().isAfter(before.updatedAt()));
        assertEquals(saved,service.read(actor(entry,"DATA_ENTRY")));
        assertEquals(1L,jdbc.queryForObject("select count(*) from audit.logs where action_type='UPDATE_REPORT_IDENTITY' and user_id=? and schema_name='system'",Long.class,admin));
        assertThrows(ReportIdentityConflict.class,()->service.save(actor(admin,"ADMIN"),edited(before,"حلب")));
        assertEquals(saved,service.read(actor(admin,"ADMIN")));
        assertEquals(1L,jdbc.queryForObject("select count(*) from audit.logs",Long.class));
        assertThrows(MasterDataForbiddenException.class,()->service.save(actor(entry,"DATA_ENTRY"),edited(saved,"حلب")));
        jdbc.update("update auth.users set is_active=false where id=?",admin);
        assertThrows(MasterDataForbiddenException.class,()->store.save(admin,edited(saved,"حلب")));
    }

    @Test void auditFailureRollsBackAndReadOnlyGatePreventsWrites() {
        var actor=actor(admin,"ADMIN");
        var before=service.read(actor);
        var readOnly=new ReportCenterService(store,()->{throw new MasterDataReadOnlyException();});
        assertThrows(MasterDataReadOnlyException.class,()->readOnly.save(actor,edited(before,"دمشق")));
        jdbc.execute("alter table audit.logs add constraint reject_report_audit check(action_type<>'UPDATE_REPORT_IDENTITY')");
        assertThrows(org.springframework.dao.DataAccessException.class,()->service.save(actor,edited(before,"دمشق")));
        assertEquals(before,service.read(actor));
        assertEquals(0L,jdbc.queryForObject("select count(*) from audit.logs",Long.class));
    }

    @Test void storeRechecksModeWithinTransactionAfterSuccessfulPreflight() {
        var actor=actor(admin,"ADMIN");
        var before=service.read(actor);
        gate.requireWritable();
        jdbc.update("update system.app_settings set value='LOCAL_READONLY' where key='APP_MODE'");
        try {
            assertThrows(MasterDataReadOnlyException.class,()->store.save(admin,edited(before,"حلب")));
            assertEquals(before,service.read(actor));
            assertEquals(0L,jdbc.queryForObject("select count(*) from audit.logs",Long.class));
        } finally {
            jdbc.update("update system.app_settings set value='SERVER' where key='APP_MODE'");
        }
        assertEquals("حلب",service.save(actor,edited(before,"حلب")).defaultCity());
        assertEquals(1L,jdbc.queryForObject("select count(*) from audit.logs",Long.class));
    }
}
