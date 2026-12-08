package io.github.waleed875.memo.modules.reports.api;

import io.github.waleed875.memo.modules.reports.application.*;
import io.github.waleed875.memo.modules.masterdata.application.*;
import io.github.waleed875.memo.platform.security.SessionUserResolver;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.Map;
import org.springframework.dao.DataAccessException;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController

public final class ReportCenterController {
    private final ReportCenterService service;
    private final SessionUserResolver sessions;
    private final ReportTableService tables;
    private final CompanyDetailedReportService companies;
    private final ReportExcelService excel;
    private final MemoLogExportService memoLog;
    private final ReportHtmlService html;
    private final ReportPdfRenderer pdf;
    private final ReportWordRenderer word;
    public ReportCenterController(ReportCenterService service,SessionUserResolver sessions,ReportTableService tables,CompanyDetailedReportService companies,ReportExcelService excel,MemoLogExportService memoLog,ReportHtmlService html,ReportPdfRenderer pdf,ReportWordRenderer word) {
        this.service=service;this.sessions=sessions;this.tables=tables;this.companies=companies;this.excel=excel;this.memoLog=memoLog;this.html=html;this.pdf=pdf;this.word=word;
    }
    private io.github.waleed875.memo.modules.identity.application.UserProfile actor(HttpServletRequest request) {
        return sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
    }
    @GetMapping("/api/reports")
    public ResponseEntity<List<ReportMeta>> catalog(HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.catalog(actor(request)));
    }
    @GetMapping("/api/reports/identity-settings")
    public ResponseEntity<ReportIdentity> identity(HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.read(actor(request)));
    }
    @PutMapping("/api/reports/identity-settings")
    public ResponseEntity<Map<String,String>> save(@RequestBody ReportIdentity identity,HttpServletRequest request) {
        service.save(actor(request),identity);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("message","تم حفظ إعدادات قالب التقرير بنجاح."));
    }
    @PostMapping("/api/reports/{key}/data")
    public ResponseEntity<ReportTable> data(@PathVariable String key,@RequestBody ReportFilter filter,HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(tables.read(actor(request),key,filter));
    }
    @GetMapping("/api/dashboard/company-report.data")
    public ResponseEntity<CompanyDetailedReport> company(
        @RequestParam(required=false) java.util.UUID companyId,
        @RequestParam(required=false) java.time.LocalDate from,@RequestParam(required=false) java.time.LocalDate to,
        @RequestParam(required=false) String dateBasis,@RequestParam(required=false) java.time.LocalDate entryCutoffDate,
        @RequestParam(required=false) java.util.UUID factoryId,@RequestParam(required=false) java.util.UUID productionLineId,
        @RequestParam(required=false) java.util.UUID noteTypeId,@RequestParam(required=false) String status,
        @RequestParam(required=false) String title,@RequestParam(required=false) String letterNumber,@RequestParam(required=false) String city,
        @RequestParam(required=false) String hijriDate,@RequestParam(required=false) String gregorianDate,
        @RequestParam(required=false) String recipient,@RequestParam(required=false) String issuerName,@RequestParam(required=false) String formEfficiency,
        HttpServletRequest request) {
        var scope=new ReportFilter(from,to,dateBasis,companyId,factoryId,productionLineId,noteTypeId,status,entryCutoffDate,null,null,null);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(companies.read(actor(request),scope,title,letterNumber,city,hijriDate,gregorianDate,recipient,issuerName,formEfficiency));
    }
    @GetMapping("/api/dashboard/company-report.html")
    public ResponseEntity<String> companyHtml(
        @RequestParam(required=false) java.util.UUID companyId,
        @RequestParam(required=false) java.time.LocalDate from,@RequestParam(required=false) java.time.LocalDate to,
        @RequestParam(required=false) String dateBasis,@RequestParam(required=false) java.time.LocalDate entryCutoffDate,
        @RequestParam(required=false) java.util.UUID factoryId,@RequestParam(required=false) java.util.UUID productionLineId,
        @RequestParam(required=false) java.util.UUID noteTypeId,@RequestParam(required=false) String status,
        @RequestParam(required=false) String title,@RequestParam(required=false) String letterNumber,@RequestParam(required=false) String city,
        @RequestParam(required=false) String hijriDate,@RequestParam(required=false) String gregorianDate,
        @RequestParam(required=false) String recipient,@RequestParam(required=false) String issuerName,@RequestParam(required=false) String formEfficiency,
        HttpServletRequest request) {
        var data=company(companyId,from,to,dateBasis,entryCutoffDate,factoryId,productionLineId,noteTypeId,status,title,letterNumber,city,hijriDate,gregorianDate,recipient,issuerName,formEfficiency,request).getBody();
        return preview(html.company(data));
    }
    @GetMapping("/api/reports/{key}/export/html")
    public ResponseEntity<String> tableHtml(@PathVariable String key,
        @RequestParam(required=false) java.util.UUID companyId,
        @RequestParam(required=false) java.time.LocalDate from,@RequestParam(required=false) java.time.LocalDate to,
        @RequestParam(required=false) String dateBasis,@RequestParam(required=false) java.time.LocalDate entryCutoffDate,
        @RequestParam(required=false) java.util.UUID factoryId,@RequestParam(required=false) java.util.UUID productionLineId,
        @RequestParam(required=false) java.util.UUID noteTypeId,@RequestParam(required=false) String status,
        @RequestParam(required=false) java.util.UUID createdBy,@RequestParam(required=false) java.util.UUID noteId,
        @RequestParam(required=false) Boolean hasWritingDate,HttpServletRequest request) {
        var filter=new ReportFilter(from,to,dateBasis,companyId,factoryId,productionLineId,noteTypeId,status,entryCutoffDate,createdBy,noteId,hasWritingDate);
        return preview(html.table(tables.read(actor(request),key,filter)));
    }
    private static ResponseEntity<String> preview(String document) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .header("Content-Security-Policy","default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
            .header("Referrer-Policy","no-referrer")
            .header("X-Content-Type-Options","nosniff")
            .contentType(org.springframework.http.MediaType.parseMediaType("text/html; charset=UTF-8")).body(document);
    }
    @GetMapping("/api/dashboard/company-report.pdf")
    public ResponseEntity<byte[]> companyPdf(
        @RequestParam(required=false) java.util.UUID companyId,
        @RequestParam(required=false) java.time.LocalDate from,@RequestParam(required=false) java.time.LocalDate to,
        @RequestParam(required=false) String dateBasis,@RequestParam(required=false) java.time.LocalDate entryCutoffDate,
        @RequestParam(required=false) java.util.UUID factoryId,@RequestParam(required=false) java.util.UUID productionLineId,
        @RequestParam(required=false) java.util.UUID noteTypeId,@RequestParam(required=false) String status,
        @RequestParam(required=false) String title,@RequestParam(required=false) String letterNumber,@RequestParam(required=false) String city,
        @RequestParam(required=false) String hijriDate,@RequestParam(required=false) String gregorianDate,
        @RequestParam(required=false) String recipient,@RequestParam(required=false) String issuerName,@RequestParam(required=false) String formEfficiency,
        HttpServletRequest request) {
        var data=company(companyId,from,to,dateBasis,entryCutoffDate,factoryId,productionLineId,noteTypeId,status,title,letterNumber,city,hijriDate,gregorianDate,recipient,issuerName,formEfficiency,request).getBody();
        return pdfDownload(pdf.render(html.company(data)),"CompanyDetailed-"+data.from()+"-"+data.to()+".pdf");
    }
    @PostMapping("/api/reports/{key}/export/pdf")
    public ResponseEntity<byte[]> tablePdf(@PathVariable String key,@RequestBody ReportFilter filter,HttpServletRequest request){
        var table=tables.read(actor(request),key,filter);
        return pdfDownload(pdf.render(html.tableForPdf(table)),table.reportKey()+".pdf");
    }
    private static ResponseEntity<byte[]> pdfDownload(byte[] bytes,String filename){
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .header("Content-Disposition","attachment; filename=\""+filename+"\"")
            .header("X-Content-Type-Options","nosniff")
            .contentType(org.springframework.http.MediaType.APPLICATION_PDF).body(bytes);
    }
    @ExceptionHandler(ReportPdfUnavailable.class)
    ResponseEntity<Map<String,String>> pdfUnavailable(ReportPdfUnavailable ex){
        return ResponseEntity.status(503).body(Map.of("message",ex.getMessage()));
    }
    @GetMapping("/api/dashboard/company-report.docx")
    public ResponseEntity<byte[]> companyWord(
        @RequestParam(required=false) java.util.UUID companyId,
        @RequestParam(required=false) java.time.LocalDate from,@RequestParam(required=false) java.time.LocalDate to,
        @RequestParam(required=false) String dateBasis,@RequestParam(required=false) java.time.LocalDate entryCutoffDate,
        @RequestParam(required=false) java.util.UUID factoryId,@RequestParam(required=false) java.util.UUID productionLineId,
        @RequestParam(required=false) java.util.UUID noteTypeId,@RequestParam(required=false) String status,
        @RequestParam(required=false) String title,@RequestParam(required=false) String letterNumber,@RequestParam(required=false) String city,
        @RequestParam(required=false) String hijriDate,@RequestParam(required=false) String gregorianDate,
        @RequestParam(required=false) String recipient,@RequestParam(required=false) String issuerName,@RequestParam(required=false) String formEfficiency,
        HttpServletRequest request) {
        var data=company(companyId,from,to,dateBasis,entryCutoffDate,factoryId,productionLineId,noteTypeId,status,title,letterNumber,city,hijriDate,gregorianDate,recipient,issuerName,formEfficiency,request).getBody();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .header("Content-Disposition","attachment; filename=\"CompanyDetailed-"+data.from()+"-"+data.to()+".docx\"")
            .header("X-Content-Type-Options","nosniff")
            .contentType(org.springframework.http.MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.wordprocessingml.document"))
            .body(word.render(data));
    }
    @GetMapping("/api/dashboard/company-report.xlsx")
    public ResponseEntity<byte[]> companyExcel(
        @RequestParam(required=false) java.util.UUID companyId,
        @RequestParam(required=false) java.time.LocalDate from,@RequestParam(required=false) java.time.LocalDate to,
        @RequestParam(required=false) String dateBasis,@RequestParam(required=false) java.time.LocalDate entryCutoffDate,
        @RequestParam(required=false) java.util.UUID factoryId,@RequestParam(required=false) java.util.UUID productionLineId,
        @RequestParam(required=false) java.util.UUID noteTypeId,@RequestParam(required=false) String status,
        @RequestParam(required=false) String title,@RequestParam(required=false) String letterNumber,@RequestParam(required=false) String city,
        @RequestParam(required=false) String hijriDate,@RequestParam(required=false) String gregorianDate,
        @RequestParam(required=false) String recipient,@RequestParam(required=false) String issuerName,@RequestParam(required=false) String formEfficiency,
        HttpServletRequest request) {
        var data=company(companyId,from,to,dateBasis,entryCutoffDate,factoryId,productionLineId,noteTypeId,status,title,letterNumber,city,hijriDate,gregorianDate,recipient,issuerName,formEfficiency,request).getBody();
        return download(excel.company(data),"CompanyDetailed-"+data.from()+"-"+data.to()+".xlsx");
    }
    @PostMapping("/api/reports/Duplicates/export/excel")
    public ResponseEntity<byte[]> duplicateExcel(@RequestBody ReportFilter filter,HttpServletRequest request) {
        return download(excel.duplicates(tables.read(actor(request),"Duplicates",filter)),"Duplicates.xlsx");
    }
    @PostMapping("/api/reports/MemoLogExport/export/excel")
    public ResponseEntity<byte[]> memoLogExcel(@RequestBody ReportFilter filter,HttpServletRequest request) {
        return download(memoLog.export(actor(request),filter),"MemoLogExport.xlsx");
    }
    private static ResponseEntity<byte[]> download(byte[] bytes,String filename) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .header("Content-Disposition","attachment; filename=\""+filename+"\"")
            .contentType(org.springframework.http.MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")).body(bytes);
    }
    @ExceptionHandler(ReportNotFound.class)
    ResponseEntity<Void> notFound() { return ResponseEntity.notFound().build(); }
    @ExceptionHandler(UnauthenticatedMasterDataAccess.class)
    ResponseEntity<Void> unauthorized() { return ResponseEntity.status(401).build(); }
    @ExceptionHandler(MasterDataForbiddenException.class)
    ResponseEntity<Void> forbidden() { return ResponseEntity.status(403).build(); }
    @ExceptionHandler(MasterDataReadOnlyException.class)
    ResponseEntity<Void> readOnly() { return ResponseEntity.status(403).build(); }
    @ExceptionHandler(MasterDataOperationException.class)
    ResponseEntity<Map<String,String>> invalid(MasterDataOperationException ex) {
        return ResponseEntity.badRequest().body(Map.of("message",ex.getMessage()));
    }
    @ExceptionHandler(ReportIdentityConflict.class)
    ResponseEntity<Map<String,String>> conflict(ReportIdentityConflict ex) {
        return ResponseEntity.status(409).body(Map.of("message",ex.getMessage()));
    }
    @ExceptionHandler(DataAccessException.class)
    ResponseEntity<Void> unavailable() { return ResponseEntity.status(503).build(); }
}
