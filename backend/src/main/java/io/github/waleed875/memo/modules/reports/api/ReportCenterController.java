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
    public ReportCenterController(ReportCenterService service,SessionUserResolver sessions,ReportTableService tables,CompanyDetailedReportService companies) {
        this.service=service;this.sessions=sessions;this.tables=tables;this.companies=companies;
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
