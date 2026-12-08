package io.github.waleed875.memo.modules.reports.application;
import java.time.*;
import java.util.UUID;
public interface CompanyDetailedReportReader {
    CompanyDetailedReport read(UUID actor,ReportFilter scope,CompanyDetailedReport.Issue issue);
}
