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
@RequestMapping("/api/reports")
public final class ReportCenterController {
    private final ReportCenterService service;
    private final SessionUserResolver sessions;
    private final ReportTableService tables;
    public ReportCenterController(ReportCenterService service,SessionUserResolver sessions,ReportTableService tables) {
        this.service=service;this.sessions=sessions;this.tables=tables;
    }
    private io.github.waleed875.memo.modules.identity.application.UserProfile actor(HttpServletRequest request) {
        return sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
    }
    @GetMapping
    public ResponseEntity<List<ReportMeta>> catalog(HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.catalog(actor(request)));
    }
    @GetMapping("/identity-settings")
    public ResponseEntity<ReportIdentity> identity(HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.read(actor(request)));
    }
    @PutMapping("/identity-settings")
    public ResponseEntity<Map<String,String>> save(@RequestBody ReportIdentity identity,HttpServletRequest request) {
        service.save(actor(request),identity);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("message","تم حفظ إعدادات قالب التقرير بنجاح."));
    }
    @PostMapping("/{key}/data")
    public ResponseEntity<ReportTable> data(@PathVariable String key,@RequestBody ReportFilter filter,HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(tables.read(actor(request),key,filter));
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
