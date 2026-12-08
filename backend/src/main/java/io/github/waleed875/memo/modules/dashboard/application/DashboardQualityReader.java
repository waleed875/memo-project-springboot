package io.github.waleed875.memo.modules.dashboard.application;

import java.util.UUID;

/** Fresh active DB-role validation is mandatory in the JDBC adapter. */
public interface DashboardQualityReader {
    default DashboardLineErrors lineErrors(UUID actorId, DashboardSummaryCriteria filters, int minSample) {
        throw new UnsupportedOperationException("Line error projection unavailable");
    }
    DashboardQualitySnapshot read(UUID actorId, DashboardSummaryCriteria filters, int minSample);
}
