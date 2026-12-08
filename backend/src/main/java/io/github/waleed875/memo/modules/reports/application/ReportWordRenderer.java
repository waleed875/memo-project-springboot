package io.github.waleed875.memo.modules.reports.application;

/** Editable official company document, with no additional data lookup. */
public interface ReportWordRenderer {
    byte[] render(CompanyDetailedReport report);
}
