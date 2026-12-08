package io.github.waleed875.memo.modules.reports.application;

public final class ReportPdfUnavailable extends RuntimeException {
    public ReportPdfUnavailable(){super("تعذر إنشاء ملف PDF حالياً. حاول مرة أخرى.");}
}
