package io.github.waleed875.memo.modules.reports.infrastructure;

import static org.junit.jupiter.api.Assertions.*;
import io.github.waleed875.memo.modules.reports.application.*;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataForbiddenException;
import io.github.waleed875.memo.modules.identity.application.UserProfile;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.UUID;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionProxyFactoryBean;

/** Real 001–070 reporting views and incident constraints; CI database only. */
@EnabledIfEnvironmentVariable(named="MEMO_FULL_LEGACY_SCHEMA",matches="true")
class LegacyFullSchemaReportTableTest {
    private JdbcTemplate jdbc;
    private ReportTableReader reader;
    private MemoLogDatasetReader memoLog;
    private CompanyDetailedReportService companyReports;
    private io.github.waleed875.memo.modules.dashboard.application.DashboardCompanyMetricsReader metrics;
    private UUID admin,owner,other,company,foreignCompany,type,factory,line;
    private UUID matched,created,resend,deleted,foreign;
    private LocalDate today;
    @BeforeEach void setup() {
        assertEquals("memo_legacy_parity",System.getenv("PGDATABASE"));
        var ds=new DriverManagerDataSource("jdbc:postgresql://"+System.getenv("PGHOST")+":"+System.getenv("PGPORT")+"/"+System.getenv("PGDATABASE"),System.getenv("PGUSER"),System.getenv("PGPASSWORD"));
        jdbc=new JdbcTemplate(ds);
        var proxy=new TransactionProxyFactoryBean();
        proxy.setTarget(new JdbcReportTableReader(new NamedParameterJdbcTemplate(ds)));
        proxy.setTransactionManager(new JdbcTransactionManager(ds));
        proxy.setTransactionAttributeSource(new AnnotationTransactionAttributeSource());
        proxy.setProxyInterfaces(new Class<?>[]{ReportTableReader.class});
        proxy.afterPropertiesSet();
        reader=(ReportTableReader)proxy.getObject();
        var named=new NamedParameterJdbcTemplate(ds);
        var logProxy=new TransactionProxyFactoryBean();
        logProxy.setTarget(new JdbcMemoLogDatasetReader(named));
        logProxy.setTransactionManager(new JdbcTransactionManager(ds));
        logProxy.setTransactionAttributeSource(new AnnotationTransactionAttributeSource());
        logProxy.setProxyInterfaces(new Class<?>[]{MemoLogDatasetReader.class});
        logProxy.afterPropertiesSet();
        memoLog=(MemoLogDatasetReader)logProxy.getObject();
        metrics=new io.github.waleed875.memo.modules.dashboard.infrastructure.JdbcDashboardCompanyMetricsReader(named);
        var companyProxy=new TransactionProxyFactoryBean();
        companyProxy.setTarget(new JdbcCompanyDetailedReportReader(named,metrics,new JdbcReportIdentityStore(jdbc, new io.github.waleed875.memo.modules.masterdata.infrastructure.JdbcMasterDataWriteGate(jdbc, true, "SERVER"))));
        companyProxy.setTransactionManager(new JdbcTransactionManager(ds));
        companyProxy.setTransactionAttributeSource(new AnnotationTransactionAttributeSource());
        companyProxy.setProxyInterfaces(new Class<?>[]{CompanyDetailedReportReader.class});
        companyProxy.afterPropertiesSet();
        companyReports=new CompanyDetailedReportService((CompanyDetailedReportReader)companyProxy.getObject(),
            Clock.system(ZoneId.of("Asia/Damascus")));
        admin=jdbc.queryForObject("select u.id from auth.users u join auth.roles r on r.id=u.role_id where r.code='ADMIN' and u.is_active and not u.is_deleted order by u.created_at limit 1",UUID.class);
        type=jdbc.queryForObject("select id from core.note_types where code='ENTRY'",UUID.class);
        today=jdbc.queryForObject("select current_date",LocalDate.class);
        owner=user();other=user();
        company=company();foreignCompany=company();
        factory=UUID.randomUUID();line=UUID.randomUUID();
        jdbc.update("insert into core.factories(id,company_id,name) values (?,?,'Report factory')",factory,company);
        jdbc.update("insert into core.production_lines(id,factory_id,name) values (?,?,'Report line')",line,factory);
        matched=note(company,other,"901",today.minusDays(2));
        created=note(company,owner,"902",today.minusDays(1));
        resend=note(company,owner,"903",today);
        deleted=note(company,owner,"904",today);
        foreign=note(foreignCompany,other,"905",today);
        incident("COMPANY_DUPLICATE_NUMBER",matched,created,company,"902");
        incident("COMPANY_RESEND",resend,null,company,"903");
        incident("COMPANY_RESEND",deleted,null,company,"904");
        incident("COMPANY_RESEND",foreign,null,foreignCompany,"905");
        jdbc.update("update core.notes set is_deleted=true where id=?",deleted);
    }
    private UUID user() {
        UUID id=UUID.randomUUID(),role=jdbc.queryForObject("select id from auth.roles where code='DATA_ENTRY'",UUID.class);
        jdbc.update("insert into auth.users(id,username,password_hash,full_name,role_id) values (?,?,'test-only-no-login','Report actor',?)",id,"report_"+id.toString().substring(0,12),role);
        return id;
    }
    private UUID company() {
        UUID id=UUID.randomUUID();
        jdbc.update("insert into core.companies(id,name) values (?,?)",id,"Report test "+id);
        return id;
    }
    private UUID note(UUID c,UUID actor,String number,LocalDate writing) {
        UUID id=UUID.randomUUID();
        jdbc.update("""
            insert into core.notes(id,note_number,note_number_normalized,note_type_id,company_id,
              factory_id,production_line_id,writing_date,arrival_at,created_by,status)
            values (?,?,?,?,?,?,?,?,?,?,'COMPLETE')
            """,id,number,number,type,c,c.equals(company)?factory:null,c.equals(company)?line:null,writing,today,actor);
        return id;
    }
    private void incident(String classification,UUID matched,UUID created,UUID c,String number) {
        jdbc.update("""
            insert into core.duplicate_incidents(classification,matched_note_id,created_note_id,company_id,note_type_id,
                note_number,note_number_normalized,writing_date,decided_by,metadata)
            values (?,?,?,?,?,?,?,?,?,cast(? as jsonb))
            """,classification,matched,created,c,type,number,number,today,admin,"{\"fixture\":\"protected counterpart metadata\"}");
    }
    private ReportFilter scope(UUID creator,String basis,LocalDate from,LocalDate to,LocalDate cutoff) {
        return new ReportFilter(from,to,basis,company,null,null,type,null,cutoff,creator,null,null);
    }
    private ReportTable read(UUID user,String key,ReportFilter filter) {
        var meta=new ReportMeta(key,key,"","",false);
        return reader.read(user,meta,filter.normalized(today));
    }
    @Test void memoLogUsesOriginalViewAndForcesDataEntryOwnership() {
        var scope=scope(null,"ArrivalDate",today,today,null);
        var full=read(admin,"MemoLogExport",scope);
        assertEquals(3,full.rowCount());
        assertEquals(12,full.columns().size());
        assertEquals(2,read(owner,"MemoLogExport",scope).rowCount());
        assertEquals(1,read(other,"MemoLogExport",scope).rowCount());
        var spoof=read(owner,"MemoLogExport",scope(other,"ArrivalDate",today,today,null));
        assertEquals(java.util.Set.of("902","903"),spoof.rows().stream().map(row->row.get("note_number")).collect(java.util.stream.Collectors.toSet()));
        assertEquals(1,read(admin,"MemoLogExport",scope(null,"WritingDate",today.minusDays(2),today.minusDays(2),null)).rowCount());
        assertEquals(0,read(admin,"MemoLogExport",scope(null,"ArrivalDate",today,today,today.minusDays(1))).rowCount());
        jdbc.update("update auth.users set is_active=false where id=?",owner);
        assertThrows(MasterDataForbiddenException.class,()->read(owner,"MemoLogExport",scope));
    }
    @Test void fullMemoLogWorkbookMatchesPersistedValuesAndOwnerScope() {
        var activeFields=jdbc.queryForList("""
            select ntf.field_id from core.note_type_fields ntf join core.note_fields nf on nf.id=ntf.field_id
            where ntf.note_type_id=? and ntf.is_active and not ntf.is_deleted and nf.is_active and not nf.is_deleted
            order by ntf.sort_order,ntf.field_id
            """,UUID.class,type);
        assertFalse(activeFields.isEmpty());
        jdbc.update("insert into core.note_field_values(note_id,field_id,field_value) values (?,?,1)",created,activeFields.getFirst());
        var filter=scope(other,"ArrivalDate",today,today,null).normalized(today);
        var data=memoLog.read(owner,filter);
        assertEquals(2,data.notes().size());
        assertEquals(2,data.companies().getFirst().noteCount());
        assertEquals(java.util.Set.of(created,resend),data.notes().stream().map(MemoLogDataset.Note::id).collect(java.util.stream.Collectors.toSet()));
        var sheets=MemoLogExportService.sheets(data);
        assertEquals(java.util.List.of("ملخص عام","الشركات","المذكرات","بنود المذكرات","نتائج التدقيق","الإحصاءات","الإدخال","الإخراج","المناقلة","التسليم"),
            sheets.stream().map(ReportWorkbook.Sheet::name).toList());
        assertEquals(3,sheets.get(2).rows().size());
        assertEquals(1+2*activeFields.size(),sheets.get(3).rows().size());
        assertEquals(1L,sheets.get(3).rows().stream().skip(1).filter(r->r.cells().get(5).equals(0)).count());
        assertEquals(3,sheets.get(6).rows().size());
        assertEquals(1,sheets.get(7).rows().size());
        var empty=memoLog.read(owner,scope(null,"ArrivalDate",today,today,today.minusDays(1)).normalized(today));
        assertEquals(0,empty.notes().size());
        assertEquals(0,empty.companies().getFirst().noteCount());
        assertNull(MemoLogExportService.sheets(empty).getFirst().rows().stream().filter(r->r.cells().getFirst().equals("نسبة الصحة")).findFirst().orElseThrow().cells().get(1));
        jdbc.update("update auth.users set is_active=false where id=?",owner);
        assertThrows(MasterDataForbiddenException.class,()->memoLog.read(owner,filter));
    }

    @Test void companyDocumentReusesCanonicalMetricsIdentityAndSixMonthScope() {
        var actor=new UserProfile(admin,"admin","Administrator","ADMIN");
        var filter=new ReportFilter(today,today,"ArrivalDate",company,null,null,null,null,null,null,null,null);
        var report=companyReports.read(actor,filter,"تقرير الشركة","10",null,null,null,"المدير",null,"0");
        assertEquals(company,report.companyId());
        assertEquals(3,report.metrics().totalNotes());
        var criteria=new io.github.waleed875.memo.modules.dashboard.application.DashboardSummaryCriteria(
            today,today,"ArrivalDate",company,null,null,null,null,null);
        assertEquals(metrics.read(admin,criteria,null).companyMetrics(),report.metrics());
        assertEquals(1,report.factoryCount());
        assertEquals(3,report.factories().getFirst().totalNotes());
        assertEquals(6,report.monthly().size());
        assertEquals(3,report.monthly().getLast().totalNotes());
        assertEquals(report.metrics().itemQualityPercentage(),report.monthly().getLast().itemQualityPercentage());
        assertEquals(java.math.BigDecimal.ZERO,report.issue().formEfficiencyIndex());
        assertEquals(report.identity().defaultCity(),report.issue().city());
        assertEquals(report.identity().issuingEntityName(),report.issue().issuerName());
        assertEquals("10",report.issue().letterNumber());
        var wordBytes=new OoxmlReportWordRenderer().render(report);
        var parts=new java.util.HashMap<String,String>();
        try(var zip=new java.util.zip.ZipInputStream(new java.io.ByteArrayInputStream(wordBytes))){
            for(var entry=zip.getNextEntry();entry!=null;entry=zip.getNextEntry()){
                var xml=zip.readAllBytes();
                if(entry.getName().endsWith(".png")){assertArrayEquals(ReportBrand.logoPng(),xml);continue;}
                javax.xml.parsers.DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(new java.io.ByteArrayInputStream(xml));
                parts.put(entry.getName(),new String(xml,java.nio.charset.StandardCharsets.UTF_8));
            }
        }catch(Exception ex){throw new AssertionError("Invalid DOCX package",ex);}
        assertEquals(6,parts.size());
        String document=parts.get("word/document.xml");
        assertTrue(document.contains("w:orient=\"landscape\""));
        assertTrue(document.contains("<w:bidiVisual/>"));
        assertTrue(document.contains("كفاءة النموذج (يدوي)"));
        assertTrue(document.contains(">0</w:t>"));
        assertTrue(document.contains(report.identity().republicNameArabic()));
        assertTrue(document.contains("التطور الشهري"));
        assertTrue(document.contains("أداء المصانع"));
        assertTrue(document.contains("الملخص التنفيذي لتقييم الأداء"));
        assertTrue(document.contains("r:embed=\"rId3\""));
        assertTrue(document.contains("w:fill=\"428177\"")||document.contains("w:fill=\"EDEBE0\""));
        assertTrue(document.contains("توزيع التأخير والالتزام الزمني"));
        assertTrue(document.contains("كفاءة ربط الآليات ومطابقة الإدخالات"));
        assertTrue(parts.get("word/footer1.xml").contains("NUMPAGES"));
        assertFalse(parts.get("word/_rels/document.xml.rels").contains("TargetMode=\"External\""));

        var html=new ReportHtmlService().company(report);
        assertTrue(html.contains("dir=\"rtl\""));
        assertTrue(html.contains("مؤشر كفاءة الآليات"));
        assertTrue(html.contains("التطور الشهري"));
        assertTrue(html.contains(report.identity().republicNameArabic()));
        assertTrue(html.contains("كفاءة النموذج (يدوي)</th><td>0</td>"));
        assertFalse(html.contains("<script"));
        assertTrue(html.contains("الملخص التنفيذي لتقييم الأداء"));
        assertTrue(html.contains(ReportBrand.logoDataUri()));
        assertTrue(html.contains("توزيع التأخير والالتزام الزمني"));
        assertTrue(html.contains("class=\"rate-bar\""));
        var rows=ReportExcelService.companySheet(report).rows();
        var onTime=rows.stream().filter(row->row.cells().getFirst().equals("ضمن المدة النظامية")).findFirst().orElseThrow();
        assertEquals(report.metrics().onTimeNotes(),onTime.cells().get(1));
        var linked=rows.stream().filter(row->row.cells().getFirst().equals("مذكرات إدخال مربوطة")).findFirst().orElseThrow();
        assertEquals(report.metrics().linkedEntryNotes(),linked.cells().get(1));
        if(report.metrics().linkEfficiencyPercentage()==null) assertNull(linked.cells().get(2));
        else assertEquals(0,report.metrics().linkEfficiencyPercentage().compareTo((java.math.BigDecimal)linked.cells().get(2)));
        var tableHtml=new ReportHtmlService().table(read(owner,"MemoLogExport",filter));
        assertTrue(tableHtml.contains("902"));
        assertTrue(tableHtml.contains("903"));
        assertFalse(tableHtml.contains(">901<"));

        var cutoff=new ReportFilter(today,today,"ArrivalDate",company,null,null,null,null,today.minusDays(1),null,null,null);
        var excluded=companyReports.read(actor,cutoff,null,null,null,null,null,null,null,null);
        assertEquals(0,excluded.metrics().totalNotes());
        assertNull(excluded.metrics().linkEfficiencyPercentage());
        assertEquals(0,excluded.factoryCount());
        assertTrue(excluded.factories().isEmpty());
        assertTrue(excluded.fieldErrors().isEmpty());
        assertEquals(0,excluded.monthly().getLast().totalNotes());
        assertNull(excluded.monthly().getLast().itemQualityPercentage());
        var emptyRows=ReportExcelService.companySheet(excluded).rows();
        for(String label:List.of("ضمن المدة النظامية","مذكرات إدخال مربوطة","مذكرات إدخال غير مربوطة")){
            var row=emptyRows.stream().filter(r->r.cells().getFirst().equals(label)).findFirst().orElseThrow();
            assertEquals(0,row.cells().get(1));
            assertNull(row.cells().get(2));
        }
        String emptyHtml=new ReportHtmlService().company(excluded);
        String emptyTiming=emptyHtml.substring(emptyHtml.indexOf("<h2>توزيع التأخير والالتزام الزمني</h2>"),
            emptyHtml.indexOf("<h2>التطور الشهري</h2>"));
        assertFalse(emptyTiming.contains("class=\"rate-bar\""));
        assertTrue(emptyTiming.contains("غير منطبق"));
        assertThrows(MasterDataForbiddenException.class,()->companyReports.read(
            new UserProfile(owner,"entry","Entry","DATA_ENTRY"),filter,null,null,null,null,null,null,null,null));
    }

    @Test void incidentReportUsesAffectedReferenceAndRedactsForeignCounterparts() {
        var scope=scope(null,"ArrivalDate",today,today,null);
        var result=read(admin,"Duplicates",scope);
        assertEquals(2,result.rowCount());
        assertEquals(24,result.columns().size());
        var duplicate=result.rows().get(0);
        assertEquals("COMPANY_DUPLICATE_NUMBER",duplicate.get("incident_classification"));
        assertEquals(created,duplicate.get("affected_note_id"));
        assertEquals(matched,duplicate.get("matched_note_id"));
        assertNotNull(duplicate.get("incident_metadata"));
        var resendRow=result.rows().get(1);
        assertEquals("COMPANY_RESEND",resendRow.get("incident_classification"));
        assertEquals(resend,resendRow.get("affected_note_id"));
        assertNull(resendRow.get("created_note_id"));
        var owned=read(owner,"Duplicates",scope);
        assertEquals(2,owned.rowCount());
        assertNull(owned.rows().getFirst().get("matched_note_id"));
        assertNull(owned.rows().getFirst().get("matched_note_number"));
        assertNull(owned.rows().getFirst().get("incident_metadata"));
        assertEquals(0,read(other,"Duplicates",scope).rowCount());
        assertEquals(1,read(admin,"Duplicates",scope(null,"WritingDate",today.minusDays(1),today.minusDays(1),null)).rowCount());
        assertEquals(0,read(admin,"Duplicates",scope(null,"ArrivalDate",today,today,today.minusDays(1))).rowCount());
        var narrow=new ReportFilter(today,today,"ArrivalDate",company,factory,line,type,"COMPLETE",null,null,null,null);
        assertEquals(2,read(admin,"Duplicates",narrow).rowCount());
    }
}
