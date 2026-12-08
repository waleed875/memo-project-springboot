package io.github.waleed875.memo.modules.dashboard.application;

import java.math.BigDecimal;
import java.time.LocalDate;

/** Measured monthly values, with null rates when the denominator is zero. */
public record DashboardCompanyMonthlyRow(
    LocalDate monthStart, String periodLabel, int totalNotes,
    int applicableReviewedItems, int correctItems, int errorItems,
    BigDecimal itemQualityPercentage, int cleanReviewedNotes,
    int qualityEligibleNoteCount, BigDecimal cleanReviewedNotePercent
) {}
