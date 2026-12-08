package io.github.waleed875.memo.modules.identity.infrastructure;

import static org.junit.jupiter.api.Assertions.*;

import io.github.waleed875.memo.modules.identity.application.IdentityApplicationService;
import io.github.waleed875.memo.modules.identity.application.AdminOnlyOperation;
import io.github.waleed875.memo.modules.identity.application.InvalidAdminUser;
import io.github.waleed875.memo.modules.identity.application.LoginAttempt;
import io.github.waleed875.memo.modules.identity.application.PasswordChangeOutcome;
import io.github.waleed875.memo.modules.identity.application.SessionProof;
import io.github.waleed875.memo.sharedkernel.identity.MemoRole;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * Real PostgreSQL 16 integration checks for the exact legacy auth tables
 * and update-audit schema. No schema modifications are made to a live DB.
 *
 * Surefire: unit tests (*Test), Failsafe: Docker-backed tests (*IT).
 */
@Testcontainers
class IdentityPostgresIT {
    @Container
    static final PostgreSQLContainer postgres =
        new PostgreSQLContainer("postgres:16-bookworm")
            .withDatabaseName("memo_auth_it")
            .withUsername("memo_it")
            .withPassword("memo_only_test_password");

    private static final UUID USER_ID =
        UUID.fromString("d0bbd9aa-2b51-44e4-9d97-af87d24f3224");
    private static final UUID ROLE_ID =
        UUID.fromString("8f17fa0c-8cd8-42ce-9ddd-d6a9bd56c033");
    private static final LocalDateTime INITIAL_STAMP =
        LocalDateTime.of(2026, 1, 20, 12, 15, 0);
    private static final Instant NOW =
        Instant.parse("2026-11-24T09:00:00Z");

    private static JdbcTemplate jdbc;
    private static BcryptPasswordVerifier bcrypt;
    private static JdbcUserAccountLookup users;
    private static JdbcUserPasswordWriter writer;
    private static JdbcSecurityEventAudit audit;
    private static JdbcAdminUserStore adminStore;
    private static JdbcTransactionManager manager;

    @BeforeAll
    static void createLegacyAuthFixture() {
        var dataSource = new DriverManagerDataSource(
            postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()
        );
        new ResourceDatabasePopulator(new ClassPathResource("postgres-auth-schema.sql"))
            .execute(dataSource);

        jdbc = new JdbcTemplate(dataSource);
        // Isolated fixture for legacy system.app_settings; not a production migration.
        jdbc.execute("create schema if not exists system");
        jdbc.execute("create table system.app_settings (key varchar(100) primary key, value text not null, updated_at timestamp not null default now())");
        var operationalGate = new io.github.waleed875.memo.modules.masterdata.infrastructure.JdbcMasterDataWriteGate(jdbc, true, "SERVER");
        io.github.waleed875.memo.modules.identity.application.IdentityWriteGate gate = () -> {
            try {
                operationalGate.requireWritable();
            } catch (io.github.waleed875.memo.modules.masterdata.application.MasterDataReadOnlyException denied) {
                throw new io.github.waleed875.memo.modules.identity.application.IdentityReadOnlyException();
            }
        };
        bcrypt = new BcryptPasswordVerifier();
        users = new JdbcUserAccountLookup(jdbc);
        writer = new JdbcUserPasswordWriter(jdbc, gate);
        manager = new JdbcTransactionManager(dataSource);
        audit = new JdbcSecurityEventAudit(jdbc, manager, gate);
        adminStore = new JdbcAdminUserStore(jdbc, manager, gate);
    }

    @BeforeEach
    void resetAccounts() {
        jdbc.update("insert into system.app_settings(key,value) values ('APP_MODE','SERVER') on conflict(key) do update set value=excluded.value");
        jdbc.update("delete from audit.logs");
        jdbc.update("delete from updates.audit_log");
        jdbc.update("delete from auth.users");
        jdbc.update("delete from auth.roles");
        jdbc.update("""
            insert into auth.roles(id, code, name_ar, is_active)
            values (?, 'ADMIN', 'مدير النظام', true)
            """, ROLE_ID);
        jdbc.update("""
            insert into auth.users(id, username, password_hash, full_name,
                role_id, is_active, is_deleted, must_change_password, updated_at)
            values (?, 'admin', ?, 'مدير النظام',
                ?, true, false, true, ?)
            """, USER_ID, bcrypt.hash("initial-password"), ROLE_ID, INITIAL_STAMP);
    }

    private IdentityApplicationService service() {
        return new IdentityApplicationService(
            users, bcrypt, bcrypt, writer, audit, Clock.fixed(NOW, ZoneOffset.UTC)
        );
    }

    @Test
    void readsLegacyUsersCaseInsensitivelyAndRejectsInactiveAccounts() {
        var account = users.findActiveByUsername("  ADMIN  ").orElseThrow();
        assertEquals(USER_ID, account.id());
        assertEquals(MemoRole.ADMIN, account.role());
        assertTrue(account.mustChangePassword());
        assertEquals(INITIAL_STAMP, account.updatedAt());

        jdbc.update("update auth.users set is_deleted = true where id = ?", USER_ID);
        assertTrue(users.findActiveByUsername("admin").isEmpty());
        jdbc.update("update auth.users set is_deleted = false where id = ?", USER_ID);
        jdbc.update("update auth.roles set is_active = false where id = ?", ROLE_ID);
        assertTrue(users.findActiveById(USER_ID).isEmpty());
    }

    @Test
    void changePasswordPersistsBcryptAndInvalidatesOldSessionStamp() {
        var service = service();
        assertEquals(LoginAttempt.Status.MUST_CHANGE_PASSWORD,
            service.login("admin", "initial-password").status());

        assertEquals(PasswordChangeOutcome.SUCCESS,
            service.changePassword("admin", "initial-password", "replacement-password"));

        String updatedHash = jdbc.queryForObject(
            "select password_hash from auth.users where id = ?", String.class, USER_ID
        );
        assertNotEquals("replacement-password", updatedHash);
        assertTrue(bcrypt.matches("replacement-password", updatedHash));
        assertFalse(bcrypt.matches("initial-password", updatedHash));
        assertEquals(Boolean.FALSE, jdbc.queryForObject(
            "select must_change_password from auth.users where id = ?", Boolean.class, USER_ID));

        LocalDateTime currentStamp = users.findActiveById(USER_ID).orElseThrow().updatedAt();
        assertTrue(currentStamp.isAfter(INITIAL_STAMP));
        assertEquals(LoginAttempt.Status.INVALID,
            service.login("admin", "initial-password").status());
        LoginAttempt successful = service.login("ADMIN", "replacement-password");
        assertEquals(LoginAttempt.Status.AUTHENTICATED, successful.status());

        SessionProof stale = new SessionProof(USER_ID, MemoRole.ADMIN, INITIAL_STAMP, NOW);
        assertTrue(service.current(stale).isEmpty());
        assertTrue(service.current(successful.session()).isPresent());

        Long changed = jdbc.queryForObject("""
            select count(*) from updates.audit_log
            where user_id = ? and action = 'PASSWORD_CHANGED'
            """, Long.class, USER_ID);
        assertEquals(1L, changed);
    }

    @Test
    void conditionalHashUpdateCannotOverwriteConcurrentChangeOrInactiveAccount() {
        String first = users.findActiveById(USER_ID).orElseThrow().passwordHash();
        assertTrue(writer.replaceHashIfCurrent(USER_ID, first, bcrypt.hash("first-change")));
        assertFalse(writer.replaceHashIfCurrent(USER_ID, first, bcrypt.hash("stale-change")));
        assertFalse(writer.replaceHashIfCurrent(USER_ID, "not-a-stored-hash", "anything"));
        jdbc.update("update auth.users set is_active = false where id = ?", USER_ID);
        String activeHash = jdbc.queryForObject(
            "select password_hash from auth.users where id = ?", String.class, USER_ID);
        assertFalse(writer.replaceHashIfCurrent(USER_ID, activeHash, "new-hash"));
    }

    @Test
    void auditEventsEnforceLegacyForeignKeysAndNormalizedUniqueIndex() {
        audit.record(USER_ID, "LOGIN", "تسجيل دخول إلى النظام.");
        assertEquals(1L, jdbc.queryForObject("""
            select count(*) from updates.audit_log
            where user_id = ? and action = 'LOGIN'
            """, Long.class, USER_ID));

        assertThrows(DuplicateKeyException.class, () -> jdbc.update("""
            insert into auth.users(id, username, password_hash, full_name, role_id)
            values (?, ' ADMIN ', ?, 'Duplicate User', ?)
            """, UUID.randomUUID(), bcrypt.hash("password"), ROLE_ID));
    }

    private static final UUID SECOND_ADMIN = UUID.fromString("aaaaaaaa-3333-4444-8888-222222222222");
    private static final UUID VIEWER_ROLE = UUID.fromString("bbbbbbbb-3333-4444-8888-222222222222");

    private void twoUsableAdmins() {
        jdbc.update("update auth.users set must_change_password=false where id=?", USER_ID);
        jdbc.update("insert into auth.roles(id,code,name_ar) values (?,'VIEWER','مشاهد')", VIEWER_ROLE);
        jdbc.update("""
            insert into auth.users(id,username,password_hash,full_name,role_id,must_change_password)
            values (?,'second.admin',?,'Second admin',?,false)
            """, SECOND_ADMIN, bcrypt.hash("second-admin-test-password"), ROLE_ID);
        assertEquals(2L, usableAdminCount());
    }

    private long usableAdminCount() {
        return jdbc.queryForObject("""
            select count(*) from auth.users u join auth.roles r on r.id=u.role_id
            where u.is_active and not u.is_deleted and not u.must_change_password
              and r.is_active and r.code='ADMIN'
            """, Long.class);
    }

    private long accountAuditCount() {
        return jdbc.queryForObject("select count(*) from audit.logs where action_type in ('USER_UPDATED','USER_PASSWORD_RESET')", Long.class);
    }

    private static void awaitLatch(CountDownLatch latch) {
        try {
            assertTrue(latch.await(15, TimeUnit.SECONDS), "transaction coordination timed out");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AssertionError(e);
        }
    }

    private void assertBlockedThenRejected(Runnable firstAction, Runnable secondAction,
                                          Class<? extends RuntimeException> rejection) throws Exception {
        var applied = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var started = new CountDownLatch(1);
        var pool = Executors.newFixedThreadPool(2);
        try {
            var first = pool.submit(() -> new TransactionTemplate(manager).executeWithoutResult(status -> {
                firstAction.run();
                applied.countDown();
                awaitLatch(release);
            }));
            awaitLatch(applied);
            var second = pool.submit(() -> {
                started.countDown();
                assertThrows(rejection, secondAction::run);
            });
            awaitLatch(started);
            assertThrows(TimeoutException.class, () -> second.get(300, TimeUnit.MILLISECONDS),
                "second mutation should wait for the first transaction");
            release.countDown();
            first.get(15, TimeUnit.SECONDS);
            second.get(15, TimeUnit.SECONDS);
        } finally {
            release.countDown();
            pool.shutdownNow();
            assertTrue(pool.awaitTermination(20, TimeUnit.SECONDS));
        }
    }

    @Test
    void concurrentSelfDemotionsCannotRemoveBothAdministrators() throws Exception {
        twoUsableAdmins();
        assertBlockedThenRejected(
            () -> adminStore.edit(USER_ID, USER_ID, "Former admin", VIEWER_ROLE, true, false, null),
            () -> adminStore.edit(SECOND_ADMIN, SECOND_ADMIN, "Second admin", VIEWER_ROLE, true, false, null),
            InvalidAdminUser.class);
        assertEquals(1L, usableAdminCount());
        assertEquals(1L, accountAuditCount());
        assertEquals(ROLE_ID, jdbc.queryForObject("select role_id from auth.users where id=?", UUID.class, SECOND_ADMIN));
    }

    @Test
    void administratorDisabledByConcurrentCommitCannotMutateAnotherAccount() throws Exception {
        twoUsableAdmins();
        assertBlockedThenRejected(
            () -> adminStore.edit(USER_ID, SECOND_ADMIN, "Second admin", ROLE_ID, false, false, null),
            () -> adminStore.edit(SECOND_ADMIN, USER_ID, "Unauthorized edit", ROLE_ID, true, false, null),
            AdminOnlyOperation.class);
        assertEquals(1L, usableAdminCount());
        assertEquals(1L, accountAuditCount());
        assertEquals("مدير النظام", jdbc.queryForObject("select full_name from auth.users where id=?", String.class, USER_ID));
    }

    @Test
    void resetOfLastUsableAdminIsRejectedEvenWhenAnotherAdminNeedsRotation() {
        twoUsableAdmins();
        jdbc.update("update auth.users set must_change_password=true where id=?", SECOND_ADMIN);
        String originalHash = jdbc.queryForObject("select password_hash from auth.users where id=?", String.class, USER_ID);
        assertThrows(InvalidAdminUser.class, () -> adminStore.resetPassword(
            USER_ID, USER_ID, bcrypt.hash("replacement-test-password")));
        assertEquals(1L, usableAdminCount());
        assertEquals(0L, accountAuditCount());
        assertEquals(originalHash, jdbc.queryForObject("select password_hash from auth.users where id=?", String.class, USER_ID));
    }

    @Test
    void readOnlyModeRejectsAccountAndPasswordMutationsButAllowsReadsAndLogin() {
        jdbc.update("update auth.users set must_change_password=false where id=?", USER_ID);
        var before = users.findActiveById(USER_ID).orElseThrow();
        jdbc.update("update system.app_settings set value='LOCAL_READONLY' where key='APP_MODE'");
        var denied = io.github.waleed875.memo.modules.identity.application.IdentityReadOnlyException.class;
        assertThrows(denied, () -> adminStore.create(USER_ID, "blocked-user", "Blocked", ROLE_ID, true, "unused"));
        assertThrows(denied, () -> adminStore.edit(USER_ID, USER_ID, "Blocked", ROLE_ID, true, false, null));
        assertThrows(denied, () -> adminStore.resetPassword(USER_ID, USER_ID, "unused"));
        assertThrows(denied, () -> writer.replaceHashIfCurrent(USER_ID, before.passwordHash(), "unused"));
        assertEquals(1, adminStore.listUsers().size());
        assertEquals(before.passwordHash(), users.findActiveById(USER_ID).orElseThrow().passwordHash());
        assertEquals(before.updatedAt(), users.findActiveById(USER_ID).orElseThrow().updatedAt());
        assertEquals(0L, jdbc.queryForObject("select count(*) from audit.logs", Long.class));
        assertEquals(LoginAttempt.Status.AUTHENTICATED, service().login("admin", "initial-password").status());
        jdbc.update("update system.app_settings set value='SERVER' where key='APP_MODE'");
        assertTrue(writer.replaceHashIfCurrent(USER_ID, before.passwordHash(), bcrypt.hash("new-password")));
    }

    @Test
    void modeTransitionWaitsForGuardedAccountTransaction() throws Exception {
        jdbc.update("update auth.users set must_change_password=false where id=?", USER_ID);
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var started = new CountDownLatch(1);
        var pool = Executors.newFixedThreadPool(2);
        try {
            var writerTx = pool.submit(() -> {
                new TransactionTemplate(manager).executeWithoutResult(status -> {
                    adminStore.create(USER_ID, "before-switch", "Before switch", ROLE_ID, true, "test-hash");
                    entered.countDown();
                    awaitLatch(release);
                });
            });
            awaitLatch(entered);
            var switchTx = pool.submit(() -> {
                started.countDown();
                return jdbc.update("update system.app_settings set value='LOCAL_READONLY' where key='APP_MODE'");
            });
            awaitLatch(started);
            assertThrows(TimeoutException.class, () -> switchTx.get(300, TimeUnit.MILLISECONDS));
            release.countDown();
            writerTx.get(15, TimeUnit.SECONDS);
            assertEquals(1, switchTx.get(15, TimeUnit.SECONDS));
            assertThrows(io.github.waleed875.memo.modules.identity.application.IdentityReadOnlyException.class,
                () -> adminStore.create(USER_ID, "after-switch", "After switch", ROLE_ID, true, "test-hash"));
            assertEquals(1L, jdbc.queryForObject("select count(*) from auth.users where username='before-switch'", Long.class));
            assertEquals(0L, jdbc.queryForObject("select count(*) from auth.users where username='after-switch'", Long.class));
        } finally {
            release.countDown();
            pool.shutdownNow();
            assertTrue(pool.awaitTermination(20, TimeUnit.SECONDS));
        }
    }

    @Test
    void readOnlyAuthenticationDoesNotPersistSecurityEventsAndWritableModeRestoresAudit() {
        jdbc.update("update auth.users set must_change_password=false where id=?", USER_ID);
        jdbc.update("update system.app_settings set value='LOCAL_READONLY' where key='APP_MODE'");
        var identity=service();
        assertEquals(LoginAttempt.Status.INVALID,identity.login("admin","wrong-password").status());
        var login=identity.login("admin","initial-password");
        assertEquals(LoginAttempt.Status.AUTHENTICATED,login.status());
        assertTrue(identity.current(login.session()).isPresent());
        identity.logout(login.session());
        assertEquals(0L,jdbc.queryForObject("select count(*) from updates.audit_log",Long.class));
        jdbc.update("update system.app_settings set value='SERVER' where key='APP_MODE'");
        var writable=identity.login("admin","initial-password");
        assertEquals(LoginAttempt.Status.AUTHENTICATED,writable.status());
        identity.logout(writable.session());
        assertEquals(2L,jdbc.queryForObject("select count(*) from updates.audit_log where action in ('LOGIN','LOGOUT')",Long.class));
    }

    private io.github.waleed875.memo.platform.status.SystemModeTransitionService transition(boolean enabled,String profile) {
        return new io.github.waleed875.memo.platform.status.SystemModeTransitionService(
            jdbc,manager,Clock.fixed(NOW,ZoneOffset.UTC),enabled,profile);
    }

    @Test void modeTransitionRequiresDeploymentOptInAndLiveAdminProofAndAuditsOnlyChanges() {
        jdbc.update("update auth.users set must_change_password=false where id=?",USER_ID);
        var proof=service().login("admin","initial-password").session();
        var outcomes=io.github.waleed875.memo.platform.status.SystemModeTransitionService.Outcome.class;
        var mode=transition(true,"SERVER");
        assertEquals(Enum.valueOf(outcomes,"DISABLED"),transition(false,"SERVER").change(proof,"LOCAL_READONLY"));
        assertEquals(Enum.valueOf(outcomes,"DISABLED"),transition(true,"LOCAL").change(proof,"LOCAL_READONLY"));
        assertEquals(Enum.valueOf(outcomes,"FORBIDDEN"),mode.change(null,"LOCAL_READONLY"));
        assertEquals(Enum.valueOf(outcomes,"INVALID_MODE"),mode.change(proof,"unknown"));
        assertEquals(Enum.valueOf(outcomes,"CHANGED"),mode.change(proof,"LOCAL_READONLY"));
        assertEquals("LOCAL_READONLY",jdbc.queryForObject("select value from system.app_settings where key='APP_MODE'",String.class));
        assertEquals(Enum.valueOf(outcomes,"UNCHANGED"),mode.change(proof,"LOCAL_READONLY"));
        assertEquals(Enum.valueOf(outcomes,"CHANGED"),mode.change(proof,"SERVER"));
        assertEquals(2L,jdbc.queryForObject("select count(*) from updates.audit_log where action='SYSTEM_MODE_CHANGED'",Long.class));
        jdbc.update("update auth.users set updated_at=updated_at+interval '1 second' where id=?",USER_ID);
        assertEquals(Enum.valueOf(outcomes,"FORBIDDEN"),mode.change(proof,"LOCAL_READONLY"));
        assertEquals("SERVER",jdbc.queryForObject("select value from system.app_settings where key='APP_MODE'",String.class));
        assertEquals(2L,jdbc.queryForObject("select count(*) from updates.audit_log where action='SYSTEM_MODE_CHANGED'",Long.class));
    }

    @Test void modeTransitionRollsBackWhenAuditCannotBePersisted() {
        jdbc.update("update auth.users set must_change_password=false where id=?",USER_ID);
        var proof=service().login("admin","initial-password").session();
        jdbc.execute("alter table updates.audit_log add constraint reject_mode_it check (action <> 'SYSTEM_MODE_CHANGED')");
        try {
            assertThrows(org.springframework.dao.DataIntegrityViolationException.class,
                () -> transition(true,"SERVER").change(proof,"LOCAL_READONLY"));
            assertEquals("SERVER",jdbc.queryForObject("select value from system.app_settings where key='APP_MODE'",String.class));
        } finally {
            jdbc.execute("alter table updates.audit_log drop constraint reject_mode_it");
        }
    }

    @Test void actualModeTransitionWaitsForWriterAndRejectsSubsequentWrite() throws Exception {
        jdbc.update("update auth.users set must_change_password=false where id=?", USER_ID);
        var proof=service().login("admin","initial-password").session();
        var mode=transition(true,"SERVER");
        var entered=new CountDownLatch(1);
        var release=new CountDownLatch(1);
        var started=new CountDownLatch(1);
        var pool=Executors.newFixedThreadPool(2);
        try {
            var writerTx=pool.submit(() -> {
                new TransactionTemplate(manager).executeWithoutResult(status -> {
                    adminStore.create(USER_ID,"before-actual-switch","Before",ROLE_ID,true,"test-hash");
                    entered.countDown();
                    awaitLatch(release);
                });
            });
            awaitLatch(entered);
            var switchTx=pool.submit(() -> {
                started.countDown();
                return mode.change(proof,"LOCAL_READONLY");
            });
            awaitLatch(started);
            assertThrows(TimeoutException.class, () -> switchTx.get(300,TimeUnit.MILLISECONDS));
            release.countDown();
            writerTx.get(15,TimeUnit.SECONDS);
            assertEquals(io.github.waleed875.memo.platform.status.SystemModeTransitionService.Outcome.CHANGED,
                switchTx.get(15,TimeUnit.SECONDS));
            assertThrows(io.github.waleed875.memo.modules.identity.application.IdentityReadOnlyException.class,
                () -> adminStore.create(USER_ID,"after-actual-switch","After",ROLE_ID,true,"test-hash"));
            assertEquals(1L,jdbc.queryForObject("select count(*) from auth.users where username='before-actual-switch'",Long.class));
            assertEquals(0L,jdbc.queryForObject("select count(*) from auth.users where username='after-actual-switch'",Long.class));
            assertEquals(1L,jdbc.queryForObject("select count(*) from updates.audit_log where action='SYSTEM_MODE_CHANGED'",Long.class));
            assertEquals(io.github.waleed875.memo.platform.status.SystemModeTransitionService.Outcome.CHANGED,
                mode.change(proof,"SERVER"));
        } finally {
            release.countDown();
            pool.shutdownNow();
            assertTrue(pool.awaitTermination(20,TimeUnit.SECONDS));
        }
    }
}
