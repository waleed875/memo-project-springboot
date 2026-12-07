package io.github.waleed875.memo.modules.dashboard.application;

import java.util.List;
import java.util.UUID;

/** Additive contract, separate from the pinned C# dashboard snapshot. */
public record DashboardLineErrors(DashboardSummaryCriteria effectiveFilters, int minSample, List<Line> lines) {
    public DashboardLineErrors { lines=List.copyOf(lines); }
    public record Line(UUID companyId, UUID factoryId, String factoryName, UUID lineId,
                       String lineName, long noteCount, long reviewedItems, long errorItems,
                       long unreviewedItems, List<DashboardQualitySnapshot.TopErrorField> topErrors) {
        public Line { topErrors=List.copyOf(topErrors); }
    }
}
