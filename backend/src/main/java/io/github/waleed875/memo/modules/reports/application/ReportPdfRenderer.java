package io.github.waleed875.memo.modules.reports.application;

/** Render only internally generated report markup, never caller-provided HTML. */
public interface ReportPdfRenderer {
    byte[] render(String document);
}
