package io.github.waleed875.memo.modules.reports.api;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import io.github.waleed875.memo.modules.reports.application.*;
import io.github.waleed875.memo.modules.identity.application.UserProfile;
import io.github.waleed875.memo.platform.security.SessionUserResolver;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest @AutoConfigureMockMvc
class ReportCenterControllerTest {
    @Autowired MockMvc mvc;
    @MockitoBean SessionUserResolver sessions;
    @MockitoBean ReportIdentityStore store;
    @MockitoBean io.github.waleed875.memo.modules.masterdata.application.MasterDataWriteGate gate;
    @MockitoBean ReportTableReader reader;
    @MockitoBean CompanyDetailedReportReader companyReader;
    @MockitoBean MemoLogDatasetReader memoLogReader;
    @MockitoBean ReportPdfRenderer pdfRenderer;
    @MockitoBean ReportWordRenderer wordRenderer;
    private final UUID id=UUID.randomUUID();
    private static final String PATH="/api/reports/identity-settings";
    private void actor(String role) {
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.of(new UserProfile(id,"test","Test",role)));
    }
    @Test void catalogAndIdentityRequireSessionAndPreserveLegacyKeys() throws Exception {
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        mvc.perform(get("/api/reports")).andExpect(status().isUnauthorized());
        mvc.perform(get(PATH)).andExpect(status().isUnauthorized());
        for(String role:new String[]{"ADMIN","DATA_ENTRY","REVIEWER","VIEWER"}) {
            actor(role);
            when(store.read(id)).thenReturn(ReportIdentity.defaults());
            mvc.perform(get("/api/reports")).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control","no-store"))
                .andExpect(jsonPath("$[0].key").value("CompanyDetailed"))
                .andExpect(jsonPath("$[0].isCompanyDetailed").value(true))
                .andExpect(jsonPath("$[1].key").value("MemoLogExport"))
                .andExpect(jsonPath("$[2].key").value("Duplicates"));
            mvc.perform(get(PATH)).andExpect(status().isOk())
                .andExpect(jsonPath("$.republicNameArabic").value("الجمهورية العربية السورية"));
        }
    }
    @Test void companyDocumentRequiresAdminAndValidScopeAndManualEfficiency() throws Exception {
        String path="/api/dashboard/company-report.data";
        UUID company=UUID.randomUUID();
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        mvc.perform(get(path)).andExpect(status().isUnauthorized());
        actor("DATA_ENTRY");
        mvc.perform(get(path).param("companyId",company.toString())).andExpect(status().isForbidden());
        actor("ADMIN");
        mvc.perform(get(path)).andExpect(status().isBadRequest());
        mvc.perform(get(path).param("companyId",company.toString()).param("factoryId",UUID.randomUUID().toString()))
            .andExpect(status().isBadRequest());
        mvc.perform(get(path).param("companyId",company.toString()).param("formEfficiency","101"))
            .andExpect(status().isBadRequest());
        verifyNoInteractions(companyReader);
        when(companyReader.read(eq(id),any(ReportFilter.class),any(CompanyDetailedReport.Issue.class)))
            .thenAnswer(inv->{
                ReportFilter filter=inv.getArgument(1);
                CompanyDetailedReport.Issue issue=inv.getArgument(2);
                return new CompanyDetailedReport(company,"Test","Memo","Scope",null,0,filter.from(),filter.to(),
                    filter.dateBasis(),filter.entryCutoffDate(),null,issue,ReportIdentity.defaults(),java.util.List.of(),java.util.List.of(),java.util.List.of());
            });
        mvc.perform(get(path).param("companyId",company.toString()).param("from","2026-11-01").param("to","2026-11-30").param("formEfficiency","0"))
            .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"))
            .andExpect(jsonPath("$.companyId").value(company.toString()))
            .andExpect(jsonPath("$.issue.formEfficiencyIndex").value(0))
            .andExpect(jsonPath("$.identity.republicNameArabic").value("الجمهورية العربية السورية"));
    }

    @Test void wordDownloadRequiresAdminAndUsesSameOfficialReport() throws Exception {
        String path="/api/dashboard/company-report.docx";
        UUID company=UUID.randomUUID();
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        mvc.perform(get(path).param("companyId",company.toString())).andExpect(status().isUnauthorized());
        actor("DATA_ENTRY");
        mvc.perform(get(path).param("companyId",company.toString())).andExpect(status().isForbidden());
        actor("ADMIN");
        mvc.perform(get(path)).andExpect(status().isBadRequest());
        verifyNoInteractions(companyReader,wordRenderer);
        when(companyReader.read(eq(id),any(ReportFilter.class),any(CompanyDetailedReport.Issue.class)))
            .thenAnswer(inv->{
                ReportFilter filter=inv.getArgument(1);
                CompanyDetailedReport.Issue issue=inv.getArgument(2);
                return new CompanyDetailedReport(company,"Test","Memo","Scope",null,0,filter.from(),filter.to(),
                    filter.dateBasis(),filter.entryCutoffDate(),null,issue,ReportIdentity.defaults(),java.util.List.of(),java.util.List.of(),java.util.List.of());
            });
        when(wordRenderer.render(any(CompanyDetailedReport.class))).thenReturn(new byte[]{'P','K',3,4});
        mvc.perform(get(path).param("companyId",company.toString()).param("from","2026-11-01").param("to","2026-11-30").param("formEfficiency","0"))
            .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"))
            .andExpect(header().string("Content-Disposition","attachment; filename=\"CompanyDetailed-2026-11-01-2026-11-30.docx\""))
            .andExpect(content().contentType("application/vnd.openxmlformats-officedocument.wordprocessingml.document"));
        verify(wordRenderer).render(argThat(report->company.equals(report.companyId())&&java.math.BigDecimal.ZERO.equals(report.issue().formEfficiencyIndex())));
    }

    @Test void pdfDownloadUsesAuthorizedScopeCsrfAndCorrectMime() throws Exception {
        String path="/api/reports/Duplicates/export/pdf";
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        mvc.perform(post(path).with(csrf()).contentType("application/json").content("{}")).andExpect(status().isUnauthorized());
        actor("DATA_ENTRY");
        mvc.perform(post(path).contentType("application/json").content("{}")).andExpect(status().isForbidden());
        mvc.perform(get("/api/dashboard/company-report.pdf").param("companyId",UUID.randomUUID().toString()))
            .andExpect(status().isForbidden());
        verifyNoInteractions(reader,pdfRenderer);
        when(reader.read(eq(id),any(ReportMeta.class),any(ReportFilter.class))).thenReturn(
            new ReportTable("Duplicates","Test",java.util.List.of(new ReportTable.Column("number","number","رقم المذكرة","String")),
                java.util.List.of(java.util.Map.of("number","0012")),1));
        when(pdfRenderer.render(anyString())).thenReturn("%PDF-test".getBytes(java.nio.charset.StandardCharsets.US_ASCII));
        mvc.perform(post(path).with(csrf()).contentType("application/json").content("{}"))
            .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"))
            .andExpect(header().string("Content-Disposition","attachment; filename=\"Duplicates.pdf\""))
            .andExpect(content().contentType("application/pdf"));
        verify(pdfRenderer).render(argThat(markup->markup.contains("0012")));
        when(pdfRenderer.render(anyString())).thenThrow(new ReportPdfUnavailable());
        mvc.perform(post(path).with(csrf()).contentType("application/json").content("{}"))
            .andExpect(status().isServiceUnavailable());
    }

    @Test void standaloneHtmlRequiresSessionUsesScopedReaderAndEscapesContent() throws Exception {
        String path="/api/reports/MemoLogExport/export/html";
        UUID company=UUID.randomUUID();
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        mvc.perform(get(path)).andExpect(status().isUnauthorized());
        actor("DATA_ENTRY");
        mvc.perform(get("/api/dashboard/company-report.html").param("companyId",company.toString()))
            .andExpect(status().isForbidden());
        mvc.perform(get("/api/reports/unknown/export/html")).andExpect(status().isNotFound());
        verifyNoInteractions(reader,companyReader);
        when(reader.read(eq(id),any(ReportMeta.class),any(ReportFilter.class))).thenReturn(
            new ReportTable("MemoLogExport","<script>alert(1)</script>",java.util.List.of(
                new ReportTable.Column("note_number","note_number","رقم المذكرة","String")),
                java.util.List.of(java.util.Map.of("note_number","<img src=x onerror=alert(1)>")),1));
        mvc.perform(get(path).param("companyId",company.toString()).param("from","2026-11-01").param("to","2026-11-30"))
            .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"))
            .andExpect(header().string("Content-Security-Policy",org.hamcrest.Matchers.containsString("default-src 'none'")))
            .andExpect(header().string("Referrer-Policy","no-referrer"))
            .andExpect(content().contentTypeCompatibleWith("text/html"))
            .andExpect(content().string(org.hamcrest.Matchers.containsString("dir=\"rtl\"")))
            .andExpect(content().string(org.hamcrest.Matchers.containsString("&lt;img src=x onerror=alert(1)&gt;")))
            .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("<script>"))));
        verify(reader).read(eq(id),argThat(meta->meta.key().equals("MemoLogExport")),
            argThat(filter->company.equals(filter.companyId())&&java.time.LocalDate.of(2026,11,30).equals(filter.to())));
    }

    @Test void memoLogExcelRequiresSessionAndCsrfAndReturnsTenSheets() throws Exception {
        String path="/api/reports/MemoLogExport/export/excel";
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        mvc.perform(post(path).with(csrf()).contentType("application/json").content("{}")).andExpect(status().isUnauthorized());
        actor("DATA_ENTRY");
        mvc.perform(post(path).contentType("application/json").content("{}")).andExpect(status().isForbidden());
        verifyNoInteractions(memoLogReader);
        when(memoLogReader.read(eq(id),any(ReportFilter.class))).thenAnswer(inv->
            new MemoLogDataset(inv.getArgument(1),java.util.List.of(),java.util.List.of(),java.util.List.of()));
        byte[] bytes=mvc.perform(post(path).with(csrf()).contentType("application/json").content("{}"))
            .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"))
            .andExpect(header().string("Content-Disposition","attachment; filename=\"MemoLogExport.xlsx\""))
            .andExpect(content().contentType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
            .andReturn().getResponse().getContentAsByteArray();
        int sheets=0;
        try(var zip=new java.util.zip.ZipInputStream(new java.io.ByteArrayInputStream(bytes))){
            for(var part=zip.getNextEntry();part!=null;part=zip.getNextEntry())
                if(part.getName().startsWith("xl/worksheets/sheet"))sheets++;
        }
        org.junit.jupiter.api.Assertions.assertEquals(10,sheets);
    }

    @Test void duplicateExcelReusesAuthorizedPreviewAndReturnsActualWorkbook() throws Exception {
        String path="/api/reports/Duplicates/export/excel";
        actor("DATA_ENTRY");
        mvc.perform(post(path).contentType("application/json").content("{}")).andExpect(status().isForbidden());
        verifyNoInteractions(reader);
        when(reader.read(eq(id),any(ReportMeta.class),any(ReportFilter.class))).thenReturn(
            new ReportTable("Duplicates","Test",java.util.List.of(new ReportTable.Column("affected_note_number","affected_note_number","رقم المذكرة","String")),
                java.util.List.of(java.util.Map.of("affected_note_number","0012")),1));
        var response=mvc.perform(post(path).with(csrf()).contentType("application/json").content("{}"))
            .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"))
            .andExpect(header().string("Content-Disposition","attachment; filename=\"Duplicates.xlsx\""))
            .andExpect(content().contentType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
            .andReturn().getResponse().getContentAsByteArray();
        org.junit.jupiter.api.Assertions.assertTrue(response.length>2 && response[0]=='P' && response[1]=='K');
        verify(reader).read(eq(id),argThat(meta->meta.key().equals("Duplicates")),any(ReportFilter.class));
    }

    @Test void tabularPreviewUsesExactCatalogKeysAndValidatedScope() throws Exception {
        String path="/api/reports/MemoLogExport/data";
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        mvc.perform(post(path).with(csrf()).contentType("application/json").content("{}")).andExpect(status().isUnauthorized());
        actor("DATA_ENTRY");
        mvc.perform(post(path).contentType("application/json").content("{}")).andExpect(status().isForbidden());
        mvc.perform(post("/api/reports/unknown/data").with(csrf()).contentType("application/json").content("{}")).andExpect(status().isNotFound());
        mvc.perform(post("/api/reports/CompanyDetailed/data").with(csrf()).contentType("application/json").content("{}")).andExpect(status().isBadRequest());
        mvc.perform(post(path).with(csrf()).contentType("application/json").content("{\"from\":\"2026-12-01\",\"to\":\"2026-11-01\"}"))
            .andExpect(status().isBadRequest());
        verifyNoInteractions(reader);
        when(reader.read(eq(id),any(ReportMeta.class),any(ReportFilter.class))).thenAnswer(inv->{
            ReportMeta report=inv.getArgument(1);
            return new ReportTable(report.key(),report.title(),java.util.List.of(new ReportTable.Column("note_number","note_number","رقم المذكرة","String")),
                java.util.List.of(java.util.Map.of("note_number","0012")),1);
        });
        mvc.perform(post(path).with(csrf()).contentType("application/json").content("{\"from\":\"2026-11-01\",\"to\":\"2026-11-30\",\"dateBasis\":\"ArrivalDate\"}"))
            .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"))
            .andExpect(jsonPath("$.reportKey").value("MemoLogExport"))
            .andExpect(jsonPath("$.rows[0].note_number").value("0012")).andExpect(jsonPath("$.rowCount").value(1));
        verify(reader).read(eq(id),argThat(meta->meta.key().equals("MemoLogExport")),
            argThat(filter->"ArrivalDate".equals(filter.dateBasis())&&java.time.LocalDate.of(2026,11,30).equals(filter.to())));
    }
    
    @Test void writesRequireCsrfAdminAndRejectOversizedFieldsOrStaleRevision() throws Exception {
        actor("DATA_ENTRY");
        mvc.perform(put(PATH).with(csrf()).contentType("application/json").content("{}")).andExpect(status().isForbidden());
        actor("ADMIN");
        mvc.perform(put(PATH).contentType("application/json").content("{}")).andExpect(status().isForbidden());
        mvc.perform(put(PATH).with(csrf()).contentType("application/json").content("{\"defaultCity\":\""+"A".repeat(501)+"\"}")).andExpect(status().isBadRequest());
        verifyNoInteractions(store);
        when(store.save(eq(id),any())).thenThrow(new ReportIdentityConflict());
        mvc.perform(put(PATH).with(csrf()).contentType("application/json").content("{\"defaultCity\":\"دمشق\"}")).andExpect(status().isConflict());
    }
}
