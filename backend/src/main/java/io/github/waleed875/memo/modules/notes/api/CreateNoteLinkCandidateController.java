package io.github.waleed875.memo.modules.notes.api;

import io.github.waleed875.memo.modules.masterdata.application.MasterDataForbiddenException;
import io.github.waleed875.memo.modules.masterdata.application.UnauthenticatedMasterDataAccess;
import io.github.waleed875.memo.modules.notes.application.CreateNoteLinkCandidateReader;
import io.github.waleed875.memo.modules.notes.application.NoteLinkSnapshotReader.Candidate;
import io.github.waleed875.memo.platform.security.SessionUserResolver;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** New-note search only; no arbitrary source ID or permission to read target details. */
@RestController
public final class CreateNoteLinkCandidateController {
    private final CreateNoteLinkCandidateReader reader;
    private final SessionUserResolver sessions;
    public CreateNoteLinkCandidateController(CreateNoteLinkCandidateReader reader, SessionUserResolver sessions) {
        this.reader=reader; this.sessions=sessions;
    }
    @GetMapping("/api/internal/notes/link-capabilities")
    public ResponseEntity<java.util.Map<String,Boolean>> capabilities(HttpServletRequest request) {
        var actor=sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
        if (!"ADMIN".equals(actor.role()) && !"DATA_ENTRY".equals(actor.role())) throw new MasterDataForbiddenException();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(java.util.Map.of("transferLinksEnabled",reader.transferLinksEnabled(actor.id())));
    }
    @GetMapping("/api/internal/notes/create-link-candidates")
    public ResponseEntity<List<Candidate>> search(@RequestParam UUID companyId,
        @RequestParam UUID noteTypeId, @RequestParam(defaultValue="") String noteNumberSearch,
        HttpServletRequest request) {
        var actor=sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
        if (!"ADMIN".equals(actor.role()) && !"DATA_ENTRY".equals(actor.role())) throw new MasterDataForbiddenException();
        if (noteNumberSearch.length()>100) return ResponseEntity.badRequest().build();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(reader.search(actor.id(),companyId,noteTypeId,noteNumberSearch));
    }
    @ExceptionHandler(UnauthenticatedMasterDataAccess.class)
    ResponseEntity<Void> unauthorized(){return ResponseEntity.status(401).build();}
    @ExceptionHandler(MasterDataForbiddenException.class)
    ResponseEntity<Void> forbidden(){return ResponseEntity.status(403).build();}
}
