package io.github.waleed875.memo.modules.reports.application;

import java.util.UUID;

public interface ReportTableReader {
    ReportTable read(UUID actor,ReportMeta report,ReportFilter filter);
}
