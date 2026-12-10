package io.github.waleed875.memo.modules.reports.application;

import io.github.waleed875.memo.modules.dashboard.application.DashboardCompanyMetrics;
import java.math.BigDecimal;
import java.time.*;
import java.util.*;

public record CompanyDetailedReport(UUID companyId,String companyName,String applicationName,String filterSummary,
    LocalDateTime lastArrivalAt,int factoryCount,LocalDate from,LocalDate to,String dateBasis,LocalDate entryCutoffDate,
    DashboardCompanyMetrics metrics,Issue issue,ReportIdentity identity,List<Month> monthly,List<Field> fieldErrors,List<Factory> factories,List<CounterpartCount> alternativeCounterparts) {
    public CompanyDetailedReport { alternativeCounterparts=alternativeCounterparts==null?List.of():List.copyOf(alternativeCounterparts); }
    public CompanyDetailedReport(UUID companyId,String companyName,String applicationName,String filterSummary,
        LocalDateTime lastArrivalAt,int factoryCount,LocalDate from,LocalDate to,String dateBasis,LocalDate entryCutoffDate,
        DashboardCompanyMetrics metrics,Issue issue,ReportIdentity identity,List<Month> monthly,List<Field> fieldErrors,List<Factory> factories) {
        this(companyId,companyName,applicationName,filterSummary,lastArrivalAt,factoryCount,from,to,dateBasis,entryCutoffDate,metrics,issue,identity,monthly,fieldErrors,factories,List.of());
    }
    public record CounterpartCount(String historicalName,long noteCount) {}
    public record Issue(String title,String letterNumber,String city,String hijriDate,String gregorianDate,
        String recipient,String issuerName,LocalDateTime issuedAt,BigDecimal formEfficiencyIndex) {}
    public record Month(LocalDate monthStart,String periodLabel,int totalNotes,BigDecimal itemQualityPercentage,
        BigDecimal cleanReviewedNotePercent,int cleanReviewedNotes) {}
    public record Field(UUID fieldId,String fieldLabel,int correctItems,int errorItems,int unreviewedItems,
        int notApplicableItems,int checkedItems,BigDecimal errorRate) {}
    public record Factory(UUID factoryId,String factoryName,int totalNotes,int cleanReviewedNotes,BigDecimal cleanReviewedNotePercent) {}
}
