package io.github.waleed875.memo.modules.dashboard.application;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

/** Analytical overview only; never a command or reviewer assignment queue. */
public record DashboardReviewQueue(List<Item> items,long total,int limit,int offset) {
    public DashboardReviewQueue { items=List.copyOf(items); }
    public record Item(UUID id,String noteNumber,UUID companyId,String companyName,
                       String factoryName,String productionLineName,String noteTypeName,
                       String status,String statusLabel,LocalDate writingDate,LocalDate arrivalAt,
                       LocalDateTime createdAt,Long daysInQueue,boolean isLate) {}
}
