package io.github.waleed875.memo.modules.reports.application;
import java.util.UUID;
public interface MemoLogDatasetReader {
    MemoLogDataset read(UUID actor,ReportFilter scope);
}
