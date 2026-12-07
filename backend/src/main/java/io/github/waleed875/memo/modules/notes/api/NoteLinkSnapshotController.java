package io.github.waleed875.memo.modules.notes.api;

import io.github.waleed875.memo.modules.notes.application.NoteLinkSnapshotReader;
import io.github.waleed875.memo.platform.security.SessionUserResolver;
import jakarta.servlet.http.HttpServletRequest;
import java.util.UUID;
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
    public ResponseEntity<NoteLinkSnapshotReader.Snapshot> get(@PathVariable UUID id, HttpServletRequest request) {
        var actor = sessions.resolve(request);
        if (actor.isEmpty()) return ResponseEntity.status(401).cacheControl(CacheControl.noStore()).build();
        return reader.find(id, actor.get().id())
            .map(value -> ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(value))
            .orElseGet(() -> ResponseEntity.status(404).cacheControl(CacheControl.noStore()).build());
    }
}
