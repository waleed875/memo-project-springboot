package io.github.waleed875.memo.modules.reports.application;
import java.util.List;

/** Workbook data independent of the HTTP and OOXML implementations. */
public interface ReportWorkbook {
    record Row(List<?> cells,boolean heading,int rateColumn) {
        public Row(List<?> cells,boolean heading){this(cells,heading,-1);}
    }
    record Sheet(String name,List<Row> rows,int width,boolean official) {
        public Sheet(String name,List<Row> rows,int width){this(name,rows,width,false);}
    }
    byte[] write(List<Sheet> sheets);
}
