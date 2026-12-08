package io.github.waleed875.memo.modules.notes.api;

import io.github.waleed875.memo.modules.notes.application.NoteLinkSnapshotReader;
import io.github.waleed875.memo.platform.security.SessionUserResolver;
import jakarta.servlet.http.HttpServletRequest;
import java.util.UUID;
import java.util.List;
import io.github.waleed875.memo.modules.notes.domain.NoteStatus;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

/** Read-only internal route; the reader revalidates the current database role. */
@RestController
public final class NoteLinkSnapshotController {
    private final NoteLinkSnapshotReader reader;
    private final SessionUserResolver sessions;

    public NoteLinkSnapshotController(NoteLinkSnapshotReader reader, SessionUserResolver sessions) {
        this.reader = reader;
        this.sessions = sessions;
    }

    @GetMapping("/api/internal/notes/{id}/link-snapshot")
    public ResponseEntity<NoteLinkSnapshotReader.Snapshot> get(@PathVariable UUID id, @RequestParam(defaultValue="true") boolean includeCandidates, HttpServletRequest request) {
        var actor = sessions.resolve(request);
        if (actor.isEmpty()) return ResponseEntity.status(401).cacheControl(CacheControl.noStore()).build();
        return (includeCandidates ? reader.find(id, actor.get().id()) : reader.find(id,actor.get().id(),false))
            .map(value -> ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(value))
            .orElseGet(() -> ResponseEntity.status(404).cacheControl(CacheControl.noStore()).build());
    }

    @GetMapping("/api/internal/notes/{id}/link-candidates/page")
    public ResponseEntity<NoteLinkSnapshotReader.CandidatePage> page(@PathVariable UUID id,
        @RequestParam(defaultValue="") String search,@RequestParam(defaultValue="") String type,
        @RequestParam(required=false) NoteStatus status,@RequestParam(defaultValue="1") int page,
        @RequestParam(defaultValue="10") int pageSize,HttpServletRequest request) {
        var actor=sessions.resolve(request);
        if(actor.isEmpty())return ResponseEntity.status(401).cacheControl(CacheControl.noStore()).build();
        if(!"ADMIN".equals(actor.get().role()))return ResponseEntity.status(403).cacheControl(CacheControl.noStore()).build();
        if(search.length()>100 || !List.of("","ENTRY","EXIT","TRANSFER").contains(type)
            || page<1 || page>10000 || pageSize<1 || pageSize>50)return ResponseEntity.badRequest().build();
        return reader.page(id,actor.get().id(),search.trim(),type,status==null?"":status.name(),page,pageSize)
            .map(value->ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(value))
            .orElseGet(()->ResponseEntity.status(404).cacheControl(CacheControl.noStore()).build());
    }
}
