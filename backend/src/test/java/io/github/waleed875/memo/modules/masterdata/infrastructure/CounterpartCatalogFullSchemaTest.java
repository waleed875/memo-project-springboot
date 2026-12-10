package io.github.waleed875.memo.modules.masterdata.infrastructure;

import static org.junit.jupiter.api.Assertions.*;
import io.github.waleed875.memo.modules.masterdata.application.*;
import java.util.UUID;
import java.util.List;
import java.time.LocalDate;
import io.github.waleed875.memo.modules.notes.application.NoteCreateCommand;
import io.github.waleed875.memo.modules.notes.application.NoteCreateConflict;
import io.github.waleed875.memo.modules.notes.application.NoteCreator;
import io.github.waleed875.memo.modules.notes.application.NoteSourceStore;
import io.github.waleed875.memo.modules.notes.domain.NoteSourceDraft;
import io.github.waleed875.memo.modules.notes.domain.NoteSourceType;
import io.github.waleed875.memo.modules.notes.infrastructure.JdbcNoteSourceStore;
import io.github.waleed875.memo.modules.notes.domain.NoteSaveCandidate;
import io.github.waleed875.memo.modules.notes.domain.NoteSaveValidationException;
import io.github.waleed875.memo.modules.notes.domain.IndicatorValue;
import io.github.waleed875.memo.modules.notes.infrastructure.JdbcNoteCreator;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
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
        // A selected catalog value is saved in the original create transaction.
        var active = store.save(null,"CI مياه "+UUID.randomUUID(),true,null,admin);
        var createProxy = new TransactionProxyFactoryBean();
        createProxy.setTarget(new JdbcNoteCreator(jdbc,new NamedParameterJdbcTemplate(ds),
            new JdbcMasterDataWriteGate(jdbc,true,"SERVER")));
        createProxy.setTransactionManager(new JdbcTransactionManager(ds));
        createProxy.setTransactionAttributeSource(new AnnotationTransactionAttributeSource());
        createProxy.setProxyInterfaces(new Class<?>[]{NoteCreator.class});
        createProxy.afterPropertiesSet();
        var creator=(NoteCreator)createProxy.getObject();
        UUID company=UUID.randomUUID();
        jdbc.update("insert into core.companies(id,name) values (?,'CI alternative counterpart')",company);
        UUID entry=jdbc.queryForObject("select id from core.note_types where code='ENTRY'",UUID.class);
        var fields=jdbc.query("""
            select f.field_id from core.note_type_fields f join core.note_fields d on d.id=f.field_id
            where f.note_type_id=? and f.is_active and d.is_active and not f.is_deleted and not d.is_deleted
            """,(rs,n)->new NoteSaveCandidate.IndicatorInput(rs.getObject(1,UUID.class),IndicatorValue.Correct),entry);
        var today=LocalDate.of(2026,11,25);
        var selected=new NoteCreateCommand.AlternativeCounterpart(active.id(),active.revision());
        var saved=alternativeCommand(company,entry,fields,selected,false);
        assertEquals(saved.noteId(),creator.create(saved,admin,today));
        assertEquals(active.nameAr(),jdbc.queryForObject("select other_description from core.note_sources where note_id=?",String.class,saved.noteId()));
        assertEquals(active.id(),jdbc.queryForObject("select counterpart_type_id from core.note_sources where note_id=?",UUID.class,saved.noteId()));
        assertEquals("OTHER",jdbc.queryForObject("select source_type from core.note_sources where note_id=?",String.class,saved.noteId()));
        assertTrue(jdbc.queryForObject("select reporting.fn_entry_mechanism_compliant(?,null::date)",Boolean.class,saved.noteId()));
        store.save(active.id(),active.nameAr()+" edited",false,active.revision(),admin);
        assertEquals(saved.noteId(),creator.create(saved,admin,today));
        assertEquals(active.nameAr(),jdbc.queryForObject("select other_description from core.note_sources where note_id=?",String.class,saved.noteId()));
        var stale=alternativeCommand(company,entry,fields,selected,false);
        assertThrows(NoteCreateConflict.class,()->creator.create(stale,admin,today));
        assertEquals(0L,jdbc.queryForObject("select count(*) from core.note_create_operations where operation_id=?",Long.class,stale.operationId()));
        assertEquals(0L,jdbc.queryForObject("select count(*) from core.notes where id=?",Long.class,stale.noteId()));
        var mixed=alternativeCommand(company,entry,fields,selected,true);
        assertThrows(NoteSaveValidationException.class,()->creator.create(mixed,admin,today));
        assertEquals(0L,jdbc.queryForObject("select count(*) from core.notes where id=?",Long.class,mixed.noteId()));
        var sourceProxy=new TransactionProxyFactoryBean();
        sourceProxy.setTarget(new JdbcNoteSourceStore(jdbc,new NamedParameterJdbcTemplate(ds),
            new JdbcMasterDataWriteGate(jdbc,true,"SERVER")));
        sourceProxy.setTransactionManager(new JdbcTransactionManager(ds));
        sourceProxy.setTransactionAttributeSource(new AnnotationTransactionAttributeSource());
        sourceProxy.setProxyInterfaces(new Class<?>[]{NoteSourceStore.class});
        sourceProxy.afterPropertiesSet();
        var sources=(NoteSourceStore)sourceProxy.getObject();
        var historic=sources.read(saved.noteId(),admin,false).orElseThrow();
        assertEquals(active.id(),historic.counterpartTypeId());
        assertEquals(active.nameAr(),historic.otherDescription());
        // Report scope and exported presentation must preserve the historical
        // name, even when the catalog is renamed/disabled.
        var named=new NamedParameterJdbcTemplate(ds);
        var reportReader=new io.github.waleed875.memo.modules.reports.infrastructure.JdbcCompanyDetailedReportReader(
            named,new io.github.waleed875.memo.modules.dashboard.infrastructure.JdbcDashboardCompanyMetricsReader(named),
            new io.github.waleed875.memo.modules.reports.infrastructure.JdbcReportIdentityStore(jdbc,new JdbcMasterDataWriteGate(jdbc,true,"SERVER")));
        var reportService=new io.github.waleed875.memo.modules.reports.application.CompanyDetailedReportService(
            reportReader,java.time.Clock.fixed(java.time.Instant.parse("2026-11-25T10:00:00Z"),java.time.ZoneOffset.UTC));
        var reportActor=new io.github.waleed875.memo.modules.identity.application.UserProfile(admin,"admin","Admin","ADMIN");
        var reportScope=new io.github.waleed875.memo.modules.reports.application.ReportFilter(
            LocalDate.of(2026,11,24),LocalDate.of(2026,11,24),"ArrivalDate",company,null,null,null,null,null,null,null,null);
        var report=reportService.read(reportActor,reportScope,null,null,null,null,null,null,null,null);
        assertEquals(1,report.alternativeCounterparts().size());
        assertEquals(active.nameAr(),report.alternativeCounterparts().getFirst().historicalName());
        assertEquals(1L,report.alternativeCounterparts().getFirst().noteCount());
        assertEquals(1,report.metrics().entryNotes());
        assertEquals(0,report.metrics().unlinkedEntryNotes());
        assertEquals(1,report.metrics().linkedEntryNotes());
        assertEquals(0,new java.math.BigDecimal("100").compareTo(report.metrics().linkEfficiencyPercentage()));
        assertTrue(jdbc.queryForObject("select core.counterpart_mechanism_enabled()",Boolean.class));
        // Disable and rename do not change already-recorded compliance.
        assertTrue(jdbc.queryForObject("select reporting.fn_entry_mechanism_compliant(?,null::date)",Boolean.class,saved.noteId()));
        // Alternatives have no physical arrival date, like LOOT; the caller
        // still applies its entry scope and date cutoff.
        assertTrue(jdbc.queryForObject("select reporting.fn_entry_mechanism_compliant(?,?::date)",Boolean.class,saved.noteId(),LocalDate.of(2026,11,24)));
        var period=LocalDate.of(2026,11,24);
        for(String function:List.of("fn_company_advanced_metrics","fn_company_metrics_v2")){
            assertEquals(0,jdbc.queryForObject("select unlinked_entry_notes from reporting."+function+"(?,?,?)",
                Integer.class,company,period,period));
        }
        assertEquals(0,jdbc.queryForObject("""
            select unlinked_entry_notes from reporting.fn_company_metrics_snapshot_v4(?,?,?,null::date,'ArrivalDate')
            """,Integer.class,company,period,period));
        var search=new io.github.waleed875.memo.modules.notes.infrastructure.JdbcNoteSearchReader(named);
        var criteria=new io.github.waleed875.memo.modules.notes.domain.NoteSearchCriteria(
            null,company,null,null,entry,null,null,period,period,"ArrivalDate",null,true,null,null,null,1,50);
        assertEquals(0,search.search(criteria).totalCount());
        var reportHtml=new io.github.waleed875.memo.modules.reports.application.ReportHtmlService().company(report);
        assertTrue(reportHtml.contains(active.nameAr()));
        assertTrue(reportHtml.contains("توزيع المقابل البديل"));
        var reportSheet=io.github.waleed875.memo.modules.reports.application.ReportExcelService.companySheet(report);
        assertTrue(reportSheet.rows().stream().anyMatch(r->r.cells().equals(List.of(active.nameAr(),1L))));
        var log=new io.github.waleed875.memo.modules.reports.infrastructure.JdbcMemoLogDatasetReader(named).read(admin,reportScope);
        assertEquals(1,log.notes().size());
        assertEquals(active.nameAr(),log.notes().getFirst().alternativeCounterpart());
        var logSheets=io.github.waleed875.memo.modules.reports.application.MemoLogExportService.sheets(log);
        var notesSheet=logSheets.get(2);
        int alternativeColumn=notesSheet.rows().getFirst().cells().indexOf("المقابل البديل المسجل");
        assertTrue(alternativeColumn>=0);
        assertEquals(active.nameAr(),notesSheet.rows().get(1).cells().get(alternativeColumn));
        var preview=new io.github.waleed875.memo.modules.reports.infrastructure.JdbcReportTableReader(named).read(admin,
            new io.github.waleed875.memo.modules.reports.application.ReportMeta("MemoLogExport","Memo log","","",false),reportScope);
        assertEquals(1,preview.rowCount());
        assertEquals(active.nameAr(),preview.rows().getFirst().get("alternative_counterpart"));
        String version=historic.id()+":"+historic.updatedAt();
        var replacement=store.save(null,"CI كهرباء "+UUID.randomUUID(),true,null,admin);
        var choice=new NoteSourceDraft.AlternativeCounterpart(replacement.id(),replacement.revision());
        var draft=new NoteSourceDraft(NoteSourceType.Other,null,null,List.of(),List.of(),version,choice);
        sources.save(saved.noteId(),admin,false,draft);
        var edited=sources.read(saved.noteId(),admin,false).orElseThrow();
        assertEquals(replacement.id(),edited.counterpartTypeId());
        assertEquals(replacement.nameAr(),edited.otherDescription());
        assertThrows(NoteCreateConflict.class,()->sources.save(saved.noteId(),admin,false,draft));
        assertEquals(replacement.id(),sources.read(saved.noteId(),admin,false).orElseThrow().counterpartTypeId());
        UUID transferType=jdbc.queryForObject("select id from core.note_types where code='TRANSFER'",UUID.class);
        UUID transfer=UUID.randomUUID();
        String transferNumber=Long.toString(910000000L+Math.floorMod(transfer.getMostSignificantBits(),100000000L));
        jdbc.update("""
            insert into core.notes(id,note_number,note_number_normalized,note_type_id,company_id,writing_date,arrival_at,created_by,status,is_loot)
            values (?,?,?,?,?,current_date,current_date,?,'COMPLETE',false)
            """,transfer,transferNumber,transferNumber,transferType,company,admin);
        assertThrows(org.springframework.dao.DataIntegrityViolationException.class,()->jdbc.update(
            "insert into core.note_links(source_note_id,related_note_id,created_by) values (?,?,?)",saved.noteId(),transfer,admin));
        assertEquals(0L,jdbc.queryForObject("select count(*) from core.note_links where source_note_id=? or related_note_id=?",Long.class,saved.noteId(),saved.noteId()));
        jdbc.update("update core.note_sources set other_description='explicit replacement' where note_id=?",saved.noteId());
        assertNull(jdbc.queryForObject("select counterpart_type_id from core.note_sources where note_id=?",UUID.class,saved.noteId()));
        // A free-text OTHER is not a catalog selection, and stops qualifying.
        assertFalse(jdbc.queryForObject("select reporting.fn_entry_mechanism_compliant(?,null::date)",Boolean.class,saved.noteId()));
        assertEquals(1,search.search(criteria).totalCount());
        assertEquals(saved.noteId(),search.search(criteria).items().getFirst().noteId());
        var missing=reportService.read(reportActor,reportScope,null,null,null,null,null,null,null,null);
        assertEquals(1,missing.metrics().unlinkedEntryNotes());
        assertTrue(missing.alternativeCounterparts().isEmpty());
        jdbc.update("insert into core.note_links(source_note_id,related_note_id,created_by) values (?,?,?)",saved.noteId(),transfer,admin);
        assertTrue(jdbc.queryForObject("select reporting.fn_entry_mechanism_compliant(?,null::date)",Boolean.class,saved.noteId()));
        assertEquals(0,search.search(criteria).totalCount());
        var linked=sources.read(saved.noteId(),admin,false).orElseThrow();
        var blocked=new NoteSourceDraft(NoteSourceType.Other,null,null,List.of(),List.of(),linked.id()+":"+linked.updatedAt(),choice);
        assertThrows(NoteCreateConflict.class,()->sources.save(saved.noteId(),admin,false,blocked));
        assertEquals(1L,jdbc.queryForObject("select count(*) from core.note_links where source_note_id=? and related_note_id=?",Long.class,saved.noteId(),transfer));
        // New submissions require a real compliant counterpart, while drafts
        // can still be saved. Use a separate owner and company to isolate scope.
        UUID owner=UUID.randomUUID(), submissionCompany=UUID.randomUUID();
        jdbc.update("insert into auth.users(id,username,password_hash,full_name,role_id) select ?,?,'test-only-no-login','CI owner',id from auth.roles where code='DATA_ENTRY'",owner,"ci_"+owner.toString().substring(0,12));
        jdbc.update("insert into core.companies(id,name) values (?,?)",submissionCompany,"CI submission "+submissionCompany);
        var draftRequest=alternativeCommand(submissionCompany,entry,fields,null,false);
        var dc=draftRequest.candidate();
        var completeCandidate=new NoteSaveCandidate(dc.noteNumber(),dc.companyId(),dc.noteTypeId(),null,null,
            dc.writingDate(),dc.arrivalAt(),false,false,fields);
        var attachment=new io.github.waleed875.memo.modules.notes.domain.NoteAttachment("ci.pdf",
            "%PDF-1.7\nCI submission\n%%EOF\n".getBytes(java.nio.charset.StandardCharsets.US_ASCII));
        var rejected=new NoteCreateCommand(UUID.randomUUID(),UUID.randomUUID(),completeCandidate,"not saved",attachment,List.of(),null,false,false,List.of(),null);
        var failure=assertThrows(NoteSaveValidationException.class,()->creator.create(rejected,owner,today));
        assertTrue(failure.getMessage().contains("يجب تحديد مقابل"));
        assertEquals(0L,jdbc.queryForObject("select count(*) from core.notes where id=?",Long.class,rejected.noteId()));
        assertEquals(0L,jdbc.queryForObject("select count(*) from core.note_attachments where note_id=?",Long.class,rejected.noteId()));
        assertEquals(0L,jdbc.queryForObject("select count(*) from core.note_create_operations where operation_id=?",Long.class,rejected.operationId()));
        assertEquals(draftRequest.noteId(),creator.create(draftRequest,owner,today));
        UUID draftId=draftRequest.noteId();
        var editProxy=new TransactionProxyFactoryBean();
        editProxy.setTarget(new io.github.waleed875.memo.modules.notes.infrastructure.JdbcNoteDraftEditRepository(jdbc,named,new JdbcMasterDataWriteGate(jdbc,true,"SERVER")));
        editProxy.setTransactionManager(new JdbcTransactionManager(ds));
        editProxy.setTransactionAttributeSource(new AnnotationTransactionAttributeSource());
        editProxy.setProxyInterfaces(new Class<?>[]{io.github.waleed875.memo.modules.notes.application.NoteDraftEditRepository.class});
        editProxy.afterPropertiesSet();
        var edits=(io.github.waleed875.memo.modules.notes.application.NoteDraftEditRepository)editProxy.getObject();
        var revision=jdbc.queryForObject("select updated_at from core.notes where id=?",java.time.LocalDateTime.class,draftId);
        var values=fields.stream().map(v->new io.github.waleed875.memo.modules.notes.application.NoteDraftEditCommand.IndicatorInput(v.fieldId(),IndicatorValue.Correct,null)).toList();
        var submit=new io.github.waleed875.memo.modules.notes.application.NoteDraftEditCommand(draftId,revision,"submit",false,false,values);
        var beforeHistory=jdbc.queryForObject("select count(*) from core.note_review_history where note_id=?",Long.class,draftId);
        assertTrue(assertThrows(NoteSaveValidationException.class,()->edits.edit(submit,owner,today)).getMessage().contains("يجب تحديد مقابل"));
        assertEquals("DRAFT",jdbc.queryForObject("select status from core.notes where id=?",String.class,draftId));
        assertEquals(revision,jdbc.queryForObject("select updated_at from core.notes where id=?",java.time.LocalDateTime.class,draftId));
        assertEquals(beforeHistory,jdbc.queryForObject("select count(*) from core.note_review_history where note_id=?",Long.class,draftId));
        sources.save(draftId,owner,true,new NoteSourceDraft(NoteSourceType.Other,null,null,List.of(),List.of(),"absent",choice));
        var currentRevision=jdbc.queryForObject("select updated_at from core.notes where id=?",java.time.LocalDateTime.class,draftId);
        var ready=new io.github.waleed875.memo.modules.notes.application.NoteDraftEditCommand(draftId,currentRevision,"submit with source",false,false,values);
        edits.edit(ready,owner,today);
        assertEquals("COMPLETE",jdbc.queryForObject("select status from core.notes where id=?",String.class,draftId));
        // A failed create can be retried after correction, using a fresh ID
        // and the registered counterpart; the final record is complete.
        var valid=new NoteCreateCommand(UUID.randomUUID(),UUID.randomUUID(),
            new NoteSaveCandidate(Long.toString(710000000L+Math.floorMod(UUID.randomUUID().getMostSignificantBits(),100000000L)),submissionCompany,entry,null,null,dc.writingDate(),dc.arrivalAt(),false,false,fields),
            "valid submission",attachment,List.of(),null,false,false,List.of(),
            new NoteCreateCommand.AlternativeCounterpart(replacement.id(),replacement.revision()));
        assertEquals(valid.noteId(),creator.create(valid,owner,today));
        assertEquals("COMPLETE",jdbc.queryForObject("select status from core.notes where id=?",String.class,valid.noteId()));
        // The account can still be active while its role is disabled.
        jdbc.update("update auth.roles set is_active=false where code='ADMIN'");
        try {
            assertThrows(MasterDataForbiddenException.class,()->store.save(null,"Denied inactive role",true,null,admin));
        } finally {
            jdbc.update("update auth.roles set is_active=true where code='ADMIN'");
        }
        jdbc.update("update system.app_settings set value='LOCAL' where key='APP_MODE'");
        try {
            assertThrows(MasterDataReadOnlyException.class,()->store.save(created.id(),name,true,2L,admin));
            assertTrue(store.list(true).contains(disabled));
        } finally {
            jdbc.update("update system.app_settings set value='SERVER' where key='APP_MODE'");
        }
    }
    private NoteCreateCommand alternativeCommand(UUID company, UUID type,
        List<NoteSaveCandidate.IndicatorInput> fields, NoteCreateCommand.AlternativeCounterpart selection, boolean loot) {
        UUID id=UUID.randomUUID();
        String number=Long.toString(810000000L+Math.floorMod(id.getMostSignificantBits(),100000000L));
        var candidate=new NoteSaveCandidate(number,company,type,null,null,
            LocalDate.of(2026,11,20),LocalDate.of(2026,11,24),true,false,fields);
        return new NoteCreateCommand(UUID.randomUUID(),id,candidate,"CI alternative",null,List.of(),null,loot,false,List.of(),selection);
    }
}
