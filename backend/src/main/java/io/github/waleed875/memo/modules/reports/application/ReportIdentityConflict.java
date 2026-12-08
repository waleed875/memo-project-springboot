package io.github.waleed875.memo.modules.reports.application;

public final class ReportIdentityConflict extends RuntimeException {
    public ReportIdentityConflict() { super("تغيرت إعدادات الهوية بعد فتحها. أعد تحميلها قبل الحفظ."); }
}
