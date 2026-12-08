package io.github.waleed875.memo.modules.dashboard.application;

import java.util.UUID;

/** Adapter should execute both original PostgreSQL v4 calls in one read transaction. */
public interface DashboardCompanyMetricsReader {
    default java.util.List<DashboardCompanyMonthlyRow> monthly(UUID actorId, DashboardSummaryCriteria filters) {
        throw new UnsupportedOperationException("Monthly projection unavailable");
    }
    DashboardCompanyComparison read(
        UUID actorId, DashboardSummaryCriteria filters, DashboardCompanyPeriod previous
    );
}
