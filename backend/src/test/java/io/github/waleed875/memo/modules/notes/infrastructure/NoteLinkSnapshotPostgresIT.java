package io.github.waleed875.memo.modules.notes.infrastructure;

import static org.junit.jupiter.api.Assertions.*;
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
class NoteLinkSnapshotPostgresIT {
    @Container static final PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:16-bookworm")
        .withDatabaseName("memo_link_snapshot_it").withUsername("memo_it").withPassword("test_only");
    static final UUID ADMIN = UUID.randomUUID(), OWNER = UUID.randomUUID(), OTHER = UUID.randomUUID();
    static final UUID COMPANY = UUID.randomUUID(), FOREIGN_COMPANY = UUID.randomUUID();
    static final UUID ENTRY = UUID.randomUUID(), EXIT = UUID.randomUUID();
    static final UUID SOURCE = UUID.randomUUID(), LINKED = UUID.randomUUID(), CANDIDATE = UUID.randomUUID(),
        FOREIGN = UUID.randomUUID(), WRONG_TYPE = UUID.randomUUID(), DELETED = UUID.randomUUID();
    static JdbcNoteLinkSnapshotReader reader;

    @BeforeAll static void init() {
        var ds = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        new ResourceDatabasePopulator(new ClassPathResource("postgres-masterdata-schema.sql"),
            new ClassPathResource("postgres-notes-detail-schema.sql")).execute(ds);
        var jdbc = new JdbcTemplate(ds);
        UUID adminRole = UUID.randomUUID(), entryRole = UUID.randomUUID();
        jdbc.update("insert into auth.roles(id,code,name_ar) values (?, 'ADMIN','Admin'), (?, 'DATA_ENTRY','Entry')", adminRole, entryRole);
        jdbc.update("""
            insert into auth.users(id,username,password_hash,full_name,role_id)
            values (?, 'admin','test','Admin',?), (?, 'owner','test','Owner',?), (?, 'other','test','Other',?)
            """, ADMIN, adminRole, OWNER, entryRole, OTHER, entryRole);
        jdbc.update("insert into core.companies(id,name) values (?, 'A'), (?, 'B')", COMPANY, FOREIGN_COMPANY);
        jdbc.update("insert into core.note_types(id,code,name_ar) values (?, 'ENTRY','Entry'), (?, 'EXIT','Exit')", ENTRY, EXIT);
        note(jdbc,SOURCE,COMPANY,ENTRY,OWNER,false);
        note(jdbc,LINKED,COMPANY,EXIT,OWNER,false);
        note(jdbc,CANDIDATE,COMPANY,EXIT,OTHER,false);
        note(jdbc,FOREIGN,FOREIGN_COMPANY,EXIT,OWNER,false);
        note(jdbc,WRONG_TYPE,COMPANY,ENTRY,OWNER,false);
        note(jdbc,DELETED,COMPANY,EXIT,OWNER,true);
        jdbc.update("insert into core.note_links(source_note_id,related_note_id) values (?,?)", LINKED,SOURCE);
        reader = new JdbcNoteLinkSnapshotReader(new NamedParameterJdbcTemplate(ds));
    }

    static void note(JdbcTemplate jdbc, UUID id, UUID company, UUID type, UUID owner, boolean deleted) {
        jdbc.update("""
            insert into core.notes(id,company_id,note_type_id,note_number,created_by,status,is_deleted)
            values (?,?,?,?,?,'APPROVED',?)
            """, id,company,type,id.toString(),owner,deleted);
    }

    @Test void adminSeesLinkedAndOnlyOppositeSameCompanyCandidatesIncludingApproved() {
        var result = reader.find(SOURCE,ADMIN).orElseThrow();
        assertTrue(result.canChange());
        assertEquals("ENTRY",result.sourceTypeCode());
        assertNotNull(result.updatedAt());
        assertEquals(Set.of(LINKED),result.linked().stream().map(n -> n.noteId()).collect(Collectors.toSet()));
        assertEquals(Set.of(CANDIDATE),result.candidates().stream().map(n -> n.noteId()).collect(Collectors.toSet()));
        assertEquals("APPROVED",result.candidates().getFirst().status().name());
    }

    @Test void lightweightSnapshotAndServerPagePreserveScopeAndRevision() {
        var full=reader.find(SOURCE,ADMIN).orElseThrow();
        var compact=reader.find(SOURCE,ADMIN,false).orElseThrow();
        assertEquals(full.updatedAt(),compact.updatedAt());
        assertEquals(full.linked(),compact.linked());
        assertTrue(compact.canChange());
        assertTrue(compact.candidates().isEmpty());
        var page=reader.page(SOURCE,ADMIN,"","EXIT","APPROVED",1,1).orElseThrow();
        assertEquals(Set.of(CANDIDATE),page.items().stream().map(n->n.noteId()).collect(Collectors.toSet()));
        assertFalse(page.hasMore());
        assertTrue(reader.page(SOURCE,ADMIN,"","ENTRY","",1,10).orElseThrow().items().isEmpty());
        assertTrue(reader.page(SOURCE,ADMIN,"","EXIT","DRAFT",1,10).orElseThrow().items().isEmpty());
        assertTrue(reader.page(SOURCE,ADMIN,"not-a-match","","",1,10).orElseThrow().items().isEmpty());
        assertTrue(reader.page(SOURCE,OWNER,"","","",1,10).isEmpty());
        assertTrue(reader.page(SOURCE,OTHER,"","","",1,10).isEmpty());
        assertThrows(IllegalArgumentException.class,()->reader.page(SOURCE,ADMIN,"","","",1,51));
    }

    @Test void ownerCanReadOwnLinksButCannotBrowseCandidatesOrForeignNotes() {
        var result = reader.find(SOURCE,OWNER).orElseThrow();
        assertFalse(result.canChange());
        assertEquals(1,result.linked().size());
        assertTrue(result.candidates().isEmpty());
        assertTrue(reader.find(SOURCE,OTHER).isEmpty());
        assertTrue(reader.find(SOURCE,UUID.randomUUID()).isEmpty());
        assertTrue(reader.find(DELETED,ADMIN).isEmpty());
    }

    @Test void accessibleNoteWithNoMatchesReturnsEmptySnapshotRatherThanNotFound() {
        var result = reader.find(FOREIGN,ADMIN).orElseThrow();
        assertTrue(result.linked().isEmpty());
        assertTrue(result.candidates().isEmpty());
    }
}
