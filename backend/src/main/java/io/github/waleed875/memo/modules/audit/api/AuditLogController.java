package io.github.waleed875.memo.modules.audit.api;

import io.github.waleed875.memo.modules.audit.application.*;
import io.github.waleed875.memo.modules.masterdata.application.*;
import io.github.waleed875.memo.platform.security.SessionUserResolver;
import jakarta.servlet.http.HttpServletRequest;
import java.time.LocalDate;
import java.util.*;
import org.springframework.dao.DataAccessException;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/admin")
public final class AuditLogController {
    private final AuditLogService service;
    private final SessionUserResolver sessions;
    public AuditLogController(AuditLogService service,SessionUserResolver sessions){this.service=service;this.sessions=sessions;}
    @GetMapping("/audit-logs")
    public ResponseEntity<AuditLogPage> search(HttpServletRequest request,
        @RequestParam(required=false) UUID userId,@RequestParam(required=false) String actionType,
        @RequestParam(required=false) String duplicateClassification,@RequestParam(required=false) UUID companyId,
        @RequestParam(required=false) String noteNumber,@RequestParam(required=false) String descriptionSearch,
        @RequestParam(defaultValue="false") boolean duplicateAttemptsOnly,@RequestParam(required=false) String tableName,
        @RequestParam(required=false) LocalDate from,@RequestParam(required=false) LocalDate to,
        @RequestParam(defaultValue="1") int pageNumber,@RequestParam(defaultValue="100") int pageSize){
        var actor=sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
        if(!"ADMIN".equals(actor.role()))throw new MasterDataForbiddenException();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.search(actor,
            new AuditLogFilter(userId,actionType,duplicateClassification,companyId,noteNumber,descriptionSearch,
                duplicateAttemptsOnly,tableName,from,to,pageNumber,pageSize)));
    }
    @GetMapping("/audit-actions")
    public ResponseEntity<List<String>> actions(HttpServletRequest request){
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.actions(sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new)));
    }
    @ExceptionHandler(UnauthenticatedMasterDataAccess.class)
    ResponseEntity<Void> unauthorized(){return ResponseEntity.status(401).cacheControl(CacheControl.noStore()).build();}
    @ExceptionHandler(MasterDataForbiddenException.class)
    ResponseEntity<Void> forbidden(){return ResponseEntity.status(403).cacheControl(CacheControl.noStore()).build();}
    @ExceptionHandler(MasterDataOperationException.class)
    ResponseEntity<Map<String,String>> invalid(MasterDataOperationException ex){return ResponseEntity.badRequest().cacheControl(CacheControl.noStore()).body(Map.of("message",ex.getMessage()));}
    @ExceptionHandler(DataAccessException.class)
    ResponseEntity<Void> unavailable(){return ResponseEntity.status(503).cacheControl(CacheControl.noStore()).build();}
}
