package io.github.waleed875.memo.modules.notes.api;

import io.github.waleed875.memo.modules.notes.application.IncompleteIndicatorQueueReader;
import io.github.waleed875.memo.modules.notes.application.CompleteIndicatorCommand;
import io.github.waleed875.memo.modules.notes.application.CompleteIndicatorService;
import io.github.waleed875.memo.modules.notes.application.NoteDraftEditConflict;
import io.github.waleed875.memo.modules.notes.domain.NoteSaveValidationException;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataReadOnlyException;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import io.github.waleed875.memo.modules.notes.application.NoteAccessDenied;
import io.github.waleed875.memo.modules.masterdata.application.UnauthenticatedMasterDataAccess;
import io.github.waleed875.memo.platform.security.SessionUserResolver;
import jakarta.servlet.http.HttpServletRequest;
import java.time.LocalDate;
import java.util.Map;
import java.util.UUID;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Original queue read and restricted individual completion. */
@RestController
public final class IncompleteIndicatorQueueController {
    private final IncompleteIndicatorQueueReader reader;
    private final SessionUserResolver sessions;
    private final CompleteIndicatorService completion;

    public IncompleteIndicatorQueueController(IncompleteIndicatorQueueReader reader, SessionUserResolver sessions, CompleteIndicatorService completion) {
        this.reader = reader;
        this.sessions = sessions;
        this.completion = completion;
    }

    @GetMapping("/api/notes/incomplete-indicators")
    public ResponseEntity<IncompleteIndicatorQueueReader.Page> search(
        @RequestParam(required=false) UUID companyId,
        @RequestParam(required=false) UUID noteTypeId,
        @RequestParam(required=false) UUID fieldId,
        @RequestParam(required=false) UUID createdBy,
        @RequestParam(required=false) @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate from,
        @RequestParam(required=false) @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate to,
        @RequestParam(required=false) String search,
        @RequestParam(defaultValue="1") int pageNumber,
        @RequestParam(defaultValue="50") int pageSize,
        HttpServletRequest request
    ) {
        var actor = sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
        if (!"ADMIN".equals(actor.role()) && !"REVIEWER".equals(actor.role())) throw new NoteAccessDenied();
        var filter = new IncompleteIndicatorQueueReader.Filter(companyId, noteTypeId, fieldId, createdBy, from, to, pageNumber, pageSize, search);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(reader.search(actor.id(), filter));
    }

    @PostMapping("/api/notes/incomplete-indicators/complete")
    public ResponseEntity<Void> complete(@RequestBody CompleteIndicatorCommand command, HttpServletRequest request) {
        var actor = sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
        completion.complete(actor, command);
        return ResponseEntity.noContent().build();
    }

    @ExceptionHandler({NoteDraftEditConflict.class, MasterDataReadOnlyException.class})
    ResponseEntity<Map<String,String>> conflict(RuntimeException ex) {
        return ResponseEntity.status(409).body(Map.of("message", ex.getMessage()));
    }

    @ExceptionHandler(NoteSaveValidationException.class)
    ResponseEntity<Map<String,String>> invalidCommand(NoteSaveValidationException ex) {
        return ResponseEntity.badRequest().body(Map.of("message", ex.getMessage()));
    }

    @ExceptionHandler(UnauthenticatedMasterDataAccess.class)
    ResponseEntity<Void> unauthenticated() { return ResponseEntity.status(401).build(); }

    @ExceptionHandler(NoteAccessDenied.class)
    ResponseEntity<Void> forbidden() { return ResponseEntity.status(403).build(); }

    @ExceptionHandler(IllegalArgumentException.class)
    ResponseEntity<Map<String,String>> invalid() {
        return ResponseEntity.badRequest().body(Map.of("message","معايير البحث عن المؤشرات غير صالحة."));
    }
}
