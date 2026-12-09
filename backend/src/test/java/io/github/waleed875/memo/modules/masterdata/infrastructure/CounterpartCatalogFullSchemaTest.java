package io.github.waleed875.memo.modules.masterdata.infrastructure;

import static org.junit.jupiter.api.Assertions.*;
import io.github.waleed875.memo.modules.masterdata.application.*;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionProxyFactoryBean;

@EnabledIfEnvironmentVariable(named="MEMO_COUNTERPART_CATALOG_SCHEMA",matches="true")
class CounterpartCatalogFullSchemaTest {
    @Test void transactionalWritesRevisionsAuditAndLiveAuthorization() {
        assertEquals("memo_transfer_upgrade",System.getenv("PGDATABASE"));
        assertEquals("127.0.0.1",System.getenv("PGHOST"));
        var ds = new DriverManagerDataSource(
            "jdbc:postgresql://" + System.getenv("PGHOST") + ":" + System.getenv("PGPORT") + "/" + System.getenv("PGDATABASE"),
            System.getenv("PGUSER"),System.getenv("PGPASSWORD"));
        var jdbc = new JdbcTemplate(ds);
        jdbc.update("insert into system.app_settings(key,value) values ('APP_MODE','SERVER') on conflict(key) do update set value=excluded.value");
        var proxy = new TransactionProxyFactoryBean();
        proxy.setTarget(new JdbcCounterpartCatalogStore(jdbc,new JdbcMasterDataWriteGate(jdbc,true,"SERVER")));
        proxy.setTransactionManager(new JdbcTransactionManager(ds));
        proxy.setTransactionAttributeSource(new AnnotationTransactionAttributeSource());
        proxy.setProxyInterfaces(new Class<?>[]{CounterpartCatalogStore.class});
        proxy.afterPropertiesSet();
        var store = (CounterpartCatalogStore) proxy.getObject();
        UUID admin = jdbc.queryForObject("""
            select u.id from auth.users u join auth.roles r on r.id=u.role_id
            where r.code='ADMIN' and u.is_active and not u.is_deleted order by u.created_at limit 1
            """,UUID.class);
        String name = "CI counterpart "+UUID.randomUUID();
        var created = store.save(null,name,true,null,admin);
        assertEquals(1,created.revision());
        assertThrows(CounterpartCatalogConflict.class,()->store.save(null,name,true,null,admin));
        var disabled = store.save(created.id(),name+" updated",false,1L,admin);
        assertEquals(2,disabled.revision());
        assertFalse(disabled.isActive());
        assertTrue(store.list(false).stream().noneMatch(x->x.id().equals(created.id())));
        assertTrue(store.list(true).contains(disabled));
        assertThrows(CounterpartCatalogConflict.class,()->store.save(created.id(),name,true,1L,admin));
        assertThrows(MasterDataForbiddenException.class,()->store.save(null,"Denied",true,null,UUID.randomUUID()));
        assertEquals(2L,jdbc.queryForObject("""
            select count(*) from audit.logs where record_id=? and table_name='counterpart_types'
            """,Long.class,created.id()));
        assertEquals(name,jdbc.queryForObject("""
            select old_value->>'nameAr' from audit.logs where record_id=? and action_type='UPDATE_COUNTERPART_TYPE'
            """,String.class,created.id()));
        jdbc.update("update system.app_settings set value='LOCAL' where key='APP_MODE'");
        try {
            assertThrows(MasterDataReadOnlyException.class,()->store.save(created.id(),name,true,2L,admin));
            assertTrue(store.list(true).contains(disabled));
        } finally {
            jdbc.update("update system.app_settings set value='SERVER' where key='APP_MODE'");
        }
    }
}
