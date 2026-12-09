package io.github.waleed875.memo.modules.masterdata.api;

import io.github.waleed875.memo.modules.masterdata.application.*;
import io.github.waleed875.memo.modules.masterdata.domain.CounterpartType;
import io.github.waleed875.memo.platform.security.SessionUserResolver;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/master/counterpart-types")
public class CounterpartCatalogController {
    private final CounterpartCatalogService service;
    private final SessionUserResolver sessions;
    public CounterpartCatalogController(CounterpartCatalogService service, SessionUserResolver sessions) {
        this.service=service; this.sessions=sessions;
    }
    @GetMapping
    public List<CounterpartType> list(@RequestParam(defaultValue="false") boolean includeInactive, HttpServletRequest req) {
        return service.list(sessions.resolve(req).orElse(null),includeInactive);
    }
    public record Command(String nameAr, Boolean isActive, Long expectedRevision) {}
    @PostMapping
    public ResponseEntity<CounterpartType> create(@RequestBody Command body, HttpServletRequest req) {
        return ResponseEntity.status(201).body(service.save(sessions.resolve(req).orElse(null),
            null,body.nameAr(),body.isActive(),body.expectedRevision()));
    }
    @PutMapping("/{id}")
    public CounterpartType update(@PathVariable UUID id, @RequestBody Command body, HttpServletRequest req) {
        return service.save(sessions.resolve(req).orElse(null),id,body.nameAr(),body.isActive(),body.expectedRevision());
    }
    @ExceptionHandler(UnauthenticatedMasterDataAccess.class)
    public ResponseEntity<Void> unauthenticated() { return ResponseEntity.status(401).build(); }
    @ExceptionHandler({MasterDataForbiddenException.class,MasterDataReadOnlyException.class})
    public ResponseEntity<Void> forbidden() { return ResponseEntity.status(403).build(); }
    @ExceptionHandler(MasterDataOperationException.class)
    public ResponseEntity<Map<String,String>> invalid(MasterDataOperationException ex) { return error(400,ex); }
    @ExceptionHandler(CounterpartCatalogConflict.class)
    public ResponseEntity<Map<String,String>> conflict(CounterpartCatalogConflict ex) { return error(409,ex); }
    @ExceptionHandler(CounterpartCatalogUnavailable.class)
    public ResponseEntity<Map<String,String>> unavailable(CounterpartCatalogUnavailable ex) { return error(503,ex); }
    private ResponseEntity<Map<String,String>> error(int status, RuntimeException ex) {
        return ResponseEntity.status(status).body(Map.of("message",ex.getMessage()));
    }
}
