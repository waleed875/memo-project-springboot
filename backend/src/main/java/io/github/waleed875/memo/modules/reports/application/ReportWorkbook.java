package io.github.waleed875.memo.modules.reports.application;
import java.util.List;

/** Workbook data independent of the HTTP and OOXML implementations. */
public interface ReportWorkbook {
    record Row(List<?> cells,boolean heading) {}
    record Sheet(String name,List<Row> rows,int width) {}
    byte[] write(List<Sheet> sheets);
}
