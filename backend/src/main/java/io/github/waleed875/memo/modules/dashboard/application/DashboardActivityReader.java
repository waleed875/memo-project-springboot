package io.github.waleed875.memo.modules.dashboard.application;

import java.time.LocalDate;
import java.util.UUID;

/** Read-side port; JDBC verifies current live ADMIN role in its transaction. */
public interface DashboardActivityReader {
    default DashboardReviewQueue reviewQueue(UUID actorId,DashboardSummaryCriteria criteria,LocalDate businessDay,int limit,int offset) {
        throw new UnsupportedOperationException("Review queue unavailable");
    }
    DashboardActivitySnapshot read(
        UUID actorId, DashboardSummaryCriteria criteria, LocalDate businessDay
    );
}
